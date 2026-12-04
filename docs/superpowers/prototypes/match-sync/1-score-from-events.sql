-- PROTOTYPE, NOT DEPLOYED. Not a migration: nothing here is picked up by `supabase db push`.
-- Step 1 of docs/superpowers/specs/2026-12-04-match-sync-design.md: the database keeps the score.
-- Helps the web app of today as it is, old open tabs included. Undone by 1-rollback.sql.
--
-- Restoring a backup row by row would count old matches again whose score never agreed with their events.
-- Around a restore or a repair of match_events:
--   ALTER TABLE public.match_events DISABLE TRIGGER match_events_set_score;  …  ENABLE TRIGGER …
-- A repair of other columns (period, minute, suspensions) needs nothing: the trigger doesn't look at them.

-- Goes up with every change to a match or its events, so a reader can tell whether it is behind
ALTER TABLE public.matches ADD COLUMN state_version bigint NOT NULL DEFAULT 0;

-- With the rights of whoever asks: an owner may read his events
CREATE FUNCTION public.score_of(p_match_id uuid, p_team_id uuid)
RETURNS int LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT count(*)::int FROM public.match_events
  WHERE match_id = p_match_id AND team_id = p_team_id AND event_type IN ('goal', 'penalty_goal', 'own_goal')
$$;
REVOKE ALL ON FUNCTION public.score_of(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.score_of(uuid, uuid) TO authenticated;

-- The match is locked before anything else happens to one of its events. Counting without the lock would
-- miss a goal saved at the same moment. Locking only when counting is too late: the foreign key has a weak
-- lock on the match by then, finish_match waits for that one, and the stronger one waits for finish_match.
CREATE FUNCTION public.lock_match_of_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Two matches when an event is moved from one to the other, always in the same order
  PERFORM 1 FROM public.matches WHERE id IN (OLD.match_id, NEW.match_id) ORDER BY id FOR NO KEY UPDATE;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER a_lock_match BEFORE INSERT OR DELETE OR UPDATE OF match_id, team_id, event_type ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION public.lock_match_of_event();

-- A goal that comes, goes or changes sides sets the score in the same transaction. Any other event only
-- raises the number, so a card on an old match leaves its score alone.
CREATE FUNCTION public.score_follows_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_goal boolean := coalesce(NEW.event_type IN ('goal', 'penalty_goal', 'own_goal'), false)
                 OR coalesce(OLD.event_type IN ('goal', 'penalty_goal', 'own_goal'), false);
BEGIN
  IF v_goal THEN
    UPDATE public.matches SET team1_score = public.score_of(id, team1_id), team2_score = public.score_of(id, team2_id)
     WHERE id IN (OLD.match_id, NEW.match_id);
  ELSE
    UPDATE public.matches SET state_version = state_version WHERE id IN (OLD.match_id, NEW.match_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER match_events_set_score AFTER INSERT OR DELETE OR UPDATE OF match_id, team_id, event_type ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION public.score_follows_events();

-- For an app (not for a migration, a repair or the server's own functions, hence no SECURITY DEFINER):
--   * what it sends as the score is only its idea of it, so it is replaced by the count. The row is still
--     updated: an app that learns "0 rows" reports a change it believes refused.
--   * a finished match stays finished, with its clock, whatever a phone that was away still sends.
CREATE FUNCTION public.match_keeps_itself()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  NEW.state_version := OLD.state_version + 1;
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF (NEW.team1_score, NEW.team2_score) IS DISTINCT FROM (OLD.team1_score, OLD.team2_score) THEN
    NEW.team1_score := public.score_of(NEW.id, NEW.team1_id);
    NEW.team2_score := public.score_of(NEW.id, NEW.team2_id);
  END IF;
  IF OLD.status = 'completed'
     AND (NEW.status, NEW.timer_status, NEW.timer_started_at, NEW.timer_elapsed_seconds, NEW.period, NEW.period_seconds)
         IS DISTINCT FROM
         (OLD.status, OLD.timer_status, OLD.timer_started_at, OLD.timer_elapsed_seconds, OLD.period, OLD.period_seconds) THEN
    RAISE EXCEPTION 'This match is over: its clock can no longer change.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER matches_keep_itself BEFORE UPDATE ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.match_keeps_itself();
