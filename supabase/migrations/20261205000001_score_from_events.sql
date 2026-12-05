-- The database counts a match's score from the goals on its timeline, and a finished match stays
-- finished. Until now each phone sent the score as its own number, worked out from what it last saw:
-- two goals from two phones counted as one, and a phone that was away could start a match again
-- that had ended. Works with the app as it is, old open tabs included: what they send as the score is
-- still accepted and changes nothing.
--
-- Applying this changes no row. Rules, reasons and tests:
-- docs/superpowers/specs/2026-12-05-score-from-events-design.md (how to apply it: the plan of the same
-- name). Taken back by scripts/score-from-events/rollback.sql.

-- Triggers need both tables without a write in progress. If that takes too long, stop with nothing
-- changed rather than make every phone wait. Below a second, because after a second Postgres looks for
-- requests that block each other, and it could be a phone's that it ends.
DO $$
BEGIN
  SET LOCAL lock_timeout = '800ms';
  LOCK TABLE public.matches, public.match_events IN SHARE ROW EXCLUSIVE MODE;
END $$;

-- The only list of what adds to a score. The app's is SCORING in src/utils/matchEdit.ts.
CREATE FUNCTION public.is_goal(p_type public.event_type)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT p_type IN ('goal', 'penalty_goal', 'own_goal') $$;

-- ===== Locks

-- The match is locked before one of its goals comes, goes or changes, so goals saved at the same moment
-- are counted one after the other. Without it each count misses the goal the other one is just saving.
-- It is the lock of an ordinary change, so cards, assists and swaps, which only point at the match,
-- don't wait for it. With the caller's rights: nobody can lock another league's match.
CREATE FUNCTION public.lock_match_of_goal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.is_goal(NEW.event_type) OR public.is_goal(OLD.event_type) THEN
    -- Two matches when a goal is moved from one to the other. In any order: moves take turns (below).
    PERFORM 1 FROM public.matches WHERE id IN (OLD.match_id, NEW.match_id) FOR NO KEY UPDATE;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

CREATE TRIGGER match_events_lock_match BEFORE INSERT OR DELETE OR UPDATE OF match_id, team_id, event_type ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION public.lock_match_of_goal();

-- Taking back or moving a goal locks the goal and then its match; deleting a match locks the match and
-- then its goals. If they met, each would wait for the other, so they take turns. Both are for the
-- league's owner only, so the turn is per account and no league waits for another. Server tasks without
-- an account (deleting a league, repairs) take turns with everybody. A later function that locks a goal
-- or a match and deletes one afterwards has to take this turn first, as has one for other accounts.
CREATE FUNCTION public.take_turns_deleting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('score_from_events', 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('score_from_events ' || auth.uid(), 0));
  ELSIF current_user <> 'anon' THEN -- a visitor can delete nothing, and must not be able to hold anybody up
    PERFORM pg_advisory_xact_lock(hashtextextended('score_from_events', 0));
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER match_events_take_turns BEFORE DELETE OR UPDATE OF match_id, team_id, event_type ON public.match_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_turns_deleting();
CREATE TRIGGER matches_take_turns BEFORE DELETE ON public.matches
  FOR EACH STATEMENT EXECUTE FUNCTION public.take_turns_deleting();

-- ===== The score follows the goals

-- Counts one match. p_gone: the team of each goal that was just taken away.
-- A match not finished always gets the count, as the match screen already does when it loads. A
-- finished match can have a score that was typed in without its goals (possible on 2026-10-04) or lost
-- one on the way. As long as goals are missing from the timeline the score stays as it is, so adding
-- one of them to an old 5-3 leaves 5-3 and not 1-0. Once the timeline has them all, it counts again.
CREATE FUNCTION public.count_score(p_match_id uuid, p_gone uuid[])
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.matches m SET team1_score = c.goals1, team2_score = c.goals2
  FROM (
    SELECT count(e.id) FILTER (WHERE e.team_id = x.team1_id)::int AS goals1,
           count(e.id) FILTER (WHERE e.team_id = x.team2_id)::int AS goals2
    FROM public.matches x LEFT JOIN public.match_events e ON e.match_id = x.id AND public.is_goal(e.event_type)
    WHERE x.id = p_match_id
  ) c
  WHERE m.id = p_match_id
    AND (m.status <> 'completed'
         OR (m.team1_score <= c.goals1 + cardinality(array_positions(p_gone, m.team1_id))
             AND m.team2_score <= c.goals2 + cardinality(array_positions(p_gone, m.team2_id))))
$$;

-- In the same transaction as the goal. SECURITY DEFINER, because that is how the triggers on matches
-- tell the database's own count from a number an app sends. It runs after the security rules have
-- accepted the goal, and sets nothing but the score of that goal's match.
CREATE FUNCTION public.score_follows_goals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.count_score(match_id, '{}') FROM came WHERE public.is_goal(event_type) GROUP BY match_id;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.count_score(match_id, array_agg(team_id)) FROM gone WHERE public.is_goal(event_type) GROUP BY match_id;
  ELSE
    -- Only goals that changed match or team, and events that became a goal or no longer are one
    PERFORM public.count_score(match_id, coalesce(array_agg(team_id) FILTER (WHERE was_here), '{}'))
    FROM (
      (SELECT id, match_id, team_id, true AS was_here FROM gone WHERE public.is_goal(event_type)
       EXCEPT SELECT id, match_id, team_id, true FROM came WHERE public.is_goal(event_type))
      UNION ALL
      (SELECT id, match_id, team_id, false FROM came WHERE public.is_goal(event_type)
       EXCEPT SELECT id, match_id, team_id, false FROM gone WHERE public.is_goal(event_type))
    ) moved
    GROUP BY match_id;
  END IF;
  RETURN NULL;
END $$;

-- Once per statement, when all its rows are done: a trigger that needs to see them can't be combined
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

-- The next two hold for apps (the API roles), not for migrations, repairs and the server's own
-- functions, so they need the caller's role: no SECURITY DEFINER.

-- An app's score is only what that phone last saw. The change is still saved, because a phone that is
-- told "no rows" believes the server refused it (src/lib/outbox.ts), but the score is the count. In a
-- finished match it stays as it is, and so does a result worked out from another score.
CREATE FUNCTION public.score_is_counted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;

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

CREATE TRIGGER matches_score_is_counted BEFORE UPDATE OF team1_score, team2_score ON public.matches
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
  IF current_user IN ('anon', 'authenticated') THEN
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
REVOKE ALL ON FUNCTION public.count_score(uuid, uuid[]), public.score_follows_goals(), public.lock_match_of_goal(),
  public.take_turns_deleting(), public.score_is_counted(), public.finished_match_stays_finished() FROM PUBLIC, anon, authenticated;
