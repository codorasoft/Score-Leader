-- PROTOTYPE, NOT DEPLOYED. Not a migration: nothing here is picked up by `supabase db push`.
-- Step 1 of docs/superpowers/specs/2026-12-04-match-sync-design.md: the database keeps the score.
-- Helps the web app of today as it is, old open tabs included. Undone by 1-rollback.sql.

-- Goes up with every change to a match or its events, so a reader can tell whether it is behind
ALTER TABLE public.matches ADD COLUMN state_version bigint NOT NULL DEFAULT 0;

CREATE FUNCTION public.score_of(p_match_id uuid, p_team_id uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::int FROM public.match_events
  WHERE match_id = p_match_id AND team_id = p_team_id AND event_type IN ('goal', 'penalty_goal', 'own_goal')
$$;
REVOKE ALL ON FUNCTION public.score_of(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A change to the events sets the score in the same transaction. The lock comes first, in a statement
-- of its own: an UPDATE that counts by itself keeps the count it made before it had to wait.
CREATE FUNCTION public.score_follows_events()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match uuid := coalesce(NEW.match_id, OLD.match_id);
BEGIN
  PERFORM 1 FROM public.matches WHERE id = v_match FOR NO KEY UPDATE;
  UPDATE public.matches SET team1_score = public.score_of(id, team1_id), team2_score = public.score_of(id, team2_id)
   WHERE id = v_match;
  RETURN NULL;
END $$;
CREATE TRIGGER match_events_set_score AFTER INSERT OR UPDATE OR DELETE ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION public.score_follows_events();

-- What a phone sends as the score is only its idea of it: the events decide. And a finished match
-- stays finished, with its clock, whatever a phone that was away still sends.
CREATE FUNCTION public.match_keeps_itself()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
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
  NEW.state_version := OLD.state_version + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER matches_keep_itself BEFORE UPDATE ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.match_keeps_itself();
