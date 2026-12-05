-- The database counts a match's score from the goals on its timeline, and a finished match stays
-- finished. Until now each phone sent the score as its own number, worked out from what it last saw:
-- two goals from two phones counted as one, and a phone that was away could start a match again
-- that had ended. Works with the app as it is, old open tabs included: what they send as the score is
-- still accepted and changes nothing.
--
-- Applying this changes no row. Rules, reasons and tests:
-- docs/superpowers/specs/2026-12-05-score-from-events-design.md (how to apply it: the plan of the same
-- name). Taken back by scripts/score-from-events/rollback.sql.
--
-- ONE TRANSACTION: the whole file has to run as one transaction, as `supabase db push` sends it. Run
-- statement by statement, it stops at the second statement with nothing changed.

-- Triggers need both tables without a write in progress. If that takes too long, stop with nothing
-- changed rather than make every phone wait. Below a second, because after a second Postgres looks for
-- requests that block each other, and it could be a phone's that it ends.
DO $$
BEGIN
  SET LOCAL lock_timeout = '800ms';
  LOCK TABLE public.matches, public.match_events IN SHARE ROW EXCLUSIVE MODE;
END $$;

-- Everything below relies on those locks. They last only as long as the transaction: outside one
-- they are gone already.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_locks WHERE pid = pg_backend_pid() AND granted AND locktype = 'relation'
        AND mode = 'ShareRowExclusiveLock' AND relation IN ('public.matches'::regclass, 'public.match_events'::regclass)) <> 2 THEN
    RAISE EXCEPTION 'Apply this file as one transaction, as supabase db push does. Nothing was changed.';
  END IF;
END $$;

-- The only list of what adds to a score. The app's is SCORING in src/utils/matchEdit.ts.
CREATE FUNCTION public.is_goal(p_type public.event_type)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT p_type IN ('goal', 'penalty_goal', 'own_goal') $$;

-- ===== Taking turns

-- Taking back or moving a goal locks the goal and then its match; deleting a match locks the match and
-- then its goals. If they met, each would wait for the other, so they take turns. Both are for the
-- league's owner only, so the turn is per account and no league waits for another. Server work without
-- an account (deleting a league, repairs) takes no turn: should it meet an owner's undo in the same
-- league, Postgres ends one of the two after a second (40P01) and it can be sent again.
CREATE FUNCTION public.take_turns_deleting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('score_from_events ' || auth.uid(), 0));
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER match_events_take_turns BEFORE DELETE OR UPDATE OF match_id, team_id, event_type ON public.match_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_turns_deleting();
CREATE TRIGGER matches_take_turns BEFORE DELETE ON public.matches
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_turns_deleting();

-- ===== The score follows the goals

-- Once per statement, after the security rules have accepted its goals, in the same transaction. Every
-- match with a goal that came, went, or changed match or team is locked and then counted. The count is
-- a statement of its own, so it sees every goal that was saved while it waited for the match: goals
-- saved at the same moment are counted one after the other. Cards, assists and swaps don't wait.
-- SECURITY DEFINER, because that is how the triggers on matches tell the database's own count from a
-- number an app sends. It sets nothing but the score of the matches of those goals.
CREATE FUNCTION public.score_follows_goals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_matches uuid[];
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT match_id) INTO v_matches FROM came WHERE public.is_goal(event_type);
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT match_id) INTO v_matches FROM gone WHERE public.is_goal(event_type);
  ELSE
    SELECT array_agg(DISTINCT match_id) INTO v_matches FROM (
      (SELECT id, match_id, team_id FROM gone WHERE public.is_goal(event_type)
       EXCEPT SELECT id, match_id, team_id FROM came WHERE public.is_goal(event_type))
      UNION ALL
      (SELECT id, match_id, team_id FROM came WHERE public.is_goal(event_type)
       EXCEPT SELECT id, match_id, team_id FROM gone WHERE public.is_goal(event_type))
    ) changed;
  END IF;
  IF v_matches IS NULL THEN RETURN NULL; END IF;

  PERFORM 1 FROM public.matches WHERE id = ANY (v_matches) ORDER BY id FOR NO KEY UPDATE;
  UPDATE public.matches m SET team1_score = c.goals1, team2_score = c.goals2
  FROM (
    SELECT x.id,
           count(e.id) FILTER (WHERE e.team_id = x.team1_id)::int AS goals1,
           count(e.id) FILTER (WHERE e.team_id = x.team2_id)::int AS goals2
    FROM public.matches x LEFT JOIN public.match_events e ON e.match_id = x.id AND public.is_goal(e.event_type)
    WHERE x.id = ANY (v_matches)
    GROUP BY x.id
  ) c
  WHERE m.id = c.id;
  RETURN NULL;
END $$;

-- A trigger that needs to see all rows of its statement can't be combined
CREATE TRIGGER match_events_score_insert AFTER INSERT ON public.match_events
  REFERENCING NEW TABLE AS came
  FOR EACH STATEMENT EXECUTE FUNCTION public.score_follows_goals();
CREATE TRIGGER match_events_score_delete AFTER DELETE ON public.match_events
  REFERENCING OLD TABLE AS gone
  FOR EACH STATEMENT EXECUTE FUNCTION public.score_follows_goals();
CREATE TRIGGER match_events_score_update AFTER UPDATE ON public.match_events
  REFERENCING OLD TABLE AS gone NEW TABLE AS came
  FOR EACH STATEMENT EXECUTE FUNCTION public.score_follows_goals();

-- ===== What an app sends for a match

-- The next two hold for everybody but the database's own work, migrations and the service login (the
-- roles postgres, supabase_admin and service_role). So they need the caller's role: no SECURITY DEFINER.

-- An app's score is only what that phone last saw. The change is still saved, because a phone that is
-- told "no rows" believes the server refused it (src/lib/outbox.ts), but the score is the count, also
-- when the match is being ended. In a finished match it stays as it is, and so does a result worked out
-- from another score.
CREATE FUNCTION public.score_is_counted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN RETURN NEW; END IF;

  IF OLD.status <> 'completed' THEN
    SELECT count(*) FILTER (WHERE team_id = NEW.team1_id), count(*) FILTER (WHERE team_id = NEW.team2_id)
      INTO NEW.team1_score, NEW.team2_score
      FROM public.match_events WHERE match_id = NEW.id AND public.is_goal(event_type);
  ELSIF (NEW.team1_score, NEW.team2_score) IS DISTINCT FROM (OLD.team1_score, OLD.team2_score) THEN
    NEW.team1_score := OLD.team1_score;
    NEW.team2_score := OLD.team2_score;
    NEW.is_draw := OLD.is_draw;
    NEW.winner_team_id := OLD.winner_team_id;
    NEW.draw_resolved_by := OLD.draw_resolved_by;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER matches_score_is_counted BEFORE UPDATE OF team1_score, team2_score, status ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.score_is_counted();

-- A finished match is not started again and keeps its clock, whatever a phone that was away still
-- sends. Its goals and its winner can still be corrected on the session page.
CREATE FUNCTION public.finished_match_stays_finished()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'This match is over. Its clock can no longer change.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER matches_stay_finished
  BEFORE UPDATE OF status, period, period_seconds, timer_status, timer_started_at, timer_elapsed_seconds ON public.matches
  FOR EACH ROW
  WHEN (OLD.status = 'completed'
        AND (OLD.status, OLD.period, OLD.period_seconds, OLD.timer_status, OLD.timer_started_at, OLD.timer_elapsed_seconds)
            IS DISTINCT FROM
            (NEW.status, NEW.period, NEW.period_seconds, NEW.timer_status, NEW.timer_started_at, NEW.timer_elapsed_seconds))
  EXECUTE FUNCTION public.finished_match_stays_finished();

-- None of these is for anybody to call (is_goal has to stay callable: the triggers above use it with
-- the caller's rights)
REVOKE ALL ON FUNCTION public.score_follows_goals(), public.take_turns_deleting(), public.score_is_counted(),
  public.finished_match_stays_finished() FROM PUBLIC, anon, authenticated, service_role;
