-- PROTOTYPE, NOT DEPLOYED. Not a migration: nothing here is picked up by `supabase db push`.
-- Step 2 of docs/superpowers/specs/2026-12-04-match-sync-design.md: the few actions that two phones can
-- still spoil, each as one function that does everything or nothing, and only if the match is as the
-- phone saw it. Needs 1-score-from-events.sql. Undone by 2-rollback.sql.
--
-- All with the caller's rights (SECURITY INVOKER), like finish_match: the row-level rules decide who may.
-- All can be sent twice. A refusal is an ordinary error (400), which the pitch outbox takes as final and
-- shows (#89). The outbox needs no new kind of change for them: an insert into 'rpc/<name>' is the call.

-- ===== A swap: both players, or none, and only from the teams the coach saw them in
CREATE FUNCTION public.swap_players(p_swap_id uuid, p_match_id uuid, p_player_a uuid, p_team_a uuid, p_player_b uuid, p_team_b uuid,
  p_period int, p_elapsed_seconds int, p_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  m public.matches;
BEGIN
  SELECT * INTO m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This match is gone.'; END IF;
  -- Sent before, the answer was lost
  IF EXISTS (SELECT 1 FROM public.match_events WHERE id = p_swap_id AND match_id = p_match_id) THEN RETURN; END IF;
  IF m.status = 'completed' THEN RAISE EXCEPTION 'This match is over.'; END IF;

  PERFORM 1 FROM public.team_players WHERE (player_id, team_id) IN ((p_player_a, p_team_a), (p_player_b, p_team_b)) ORDER BY player_id FOR UPDATE;
  IF p_player_a = p_player_b OR p_team_a = p_team_b OR 2 <> (
    SELECT count(*) FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
    WHERE t.session_id = m.session_id AND (tp.player_id, tp.team_id) IN ((p_player_a, p_team_a), (p_player_b, p_team_b))) THEN
    RAISE EXCEPTION 'One of these players is in another team by now.';
  END IF;
  UPDATE public.team_players SET team_id = p_team_b WHERE player_id = p_player_a AND team_id = p_team_a;
  UPDATE public.team_players SET team_id = p_team_a WHERE player_id = p_player_b AND team_id = p_team_b;
  INSERT INTO public.match_events (id, match_id, player_id, team_id, event_type, related_event_id, period, elapsed_seconds, minute, created_at) VALUES
    (p_swap_id, p_match_id, p_player_a, p_team_b, 'swap', NULL, p_period, p_elapsed_seconds, p_elapsed_seconds / 60, p_at),
    (gen_random_uuid(), p_match_id, p_player_b, p_team_a, 'swap', p_swap_id, p_period, p_elapsed_seconds, p_elapsed_seconds / 60, p_at);
END $$;

-- ===== An undo: the event it names, whole, or nothing. Not there any more is what was asked for.
CREATE FUNCTION public.undo_match_event(p_match_id uuid, p_event_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  m public.matches;
  e public.match_events;
  partner public.match_events;
BEGIN
  -- The event, then its assist, then their match: an old tab that deletes the same ones locks in this order too
  PERFORM 1 FROM public.match_events WHERE match_id = p_match_id AND id = p_event_id FOR UPDATE;
  PERFORM 1 FROM public.match_events WHERE match_id = p_match_id AND related_event_id = p_event_id ORDER BY id FOR UPDATE;
  SELECT * INTO m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This match is gone.'; END IF;
  SELECT * INTO e FROM public.match_events WHERE id = p_event_id AND match_id = p_match_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF m.status = 'completed' THEN RAISE EXCEPTION 'This match is over.'; END IF;

  IF e.event_type = 'swap' THEN
    SELECT * INTO partner FROM public.match_events WHERE related_event_id = e.id AND event_type = 'swap';
    PERFORM 1 FROM public.team_players WHERE (player_id, team_id) IN ((e.player_id, e.team_id), (partner.player_id, partner.team_id)) ORDER BY player_id FOR UPDATE;
    -- Each row names the team that player moved to. If one has moved on since, his later swap goes first.
    IF 2 <> (SELECT count(*) FROM public.team_players WHERE (player_id, team_id) IN ((e.player_id, e.team_id), (partner.player_id, partner.team_id))) THEN
      RAISE EXCEPTION 'One of these players was swapped again: undo that swap first.';
    END IF;
    UPDATE public.team_players SET team_id = partner.team_id WHERE player_id = e.player_id AND team_id = e.team_id;
    UPDATE public.team_players SET team_id = e.team_id WHERE player_id = partner.player_id AND team_id = partner.team_id;
  END IF;
  DELETE FROM public.match_events WHERE related_event_id = e.id;
  DELETE FROM public.match_events WHERE id = e.id;
END $$;

-- ===== The clock: changed only if it still is what this phone saw when the coach tapped
-- p_seen and p_new: { period, timer_status, timer_started_at, timer_elapsed_seconds }, p_new also
-- period_seconds. No device has to be registered for it: a phone that was away has seen an older clock.
CREATE FUNCTION public.set_match_clock(p_match_id uuid, p_seen jsonb, p_new jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  m public.matches;
  seen public.matches := jsonb_populate_record(NULL::public.matches, p_seen);
  new_clock public.matches := jsonb_populate_record(NULL::public.matches, p_new);
BEGIN
  SELECT * INTO m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This match is gone.'; END IF;
  -- Sent before, the answer was lost
  IF (m.period, m.timer_status, m.timer_started_at, m.timer_elapsed_seconds, m.period_seconds) IS NOT DISTINCT FROM
     (new_clock.period, new_clock.timer_status, new_clock.timer_started_at, new_clock.timer_elapsed_seconds, new_clock.period_seconds) THEN RETURN; END IF;
  IF m.status = 'completed' THEN RAISE EXCEPTION 'This match is over.'; END IF;
  IF (m.period, m.timer_status, m.timer_started_at, m.timer_elapsed_seconds) IS DISTINCT FROM
     (seen.period, seen.timer_status, seen.timer_started_at, seen.timer_elapsed_seconds) THEN
    RAISE EXCEPTION 'The clock was changed on another device.';
  END IF;
  UPDATE public.matches SET period = new_clock.period, timer_status = new_clock.timer_status, timer_started_at = new_clock.timer_started_at,
    timer_elapsed_seconds = new_clock.timer_elapsed_seconds, period_seconds = new_clock.period_seconds,
    status = CASE WHEN new_clock.timer_status = 'running' THEN 'active' ELSE status END
   WHERE id = p_match_id;
END $$;

-- ===== The end of a match: only on the score the coach saw, and the answer says what is stored
-- { "result": "saved" | "score_differs" | "over_already", "next_match_id", "match" }. The phone shows `match`,
-- not its own idea of the result. Data, not errors: the match screen asks this itself, not the outbox.
CREATE FUNCTION public.end_match(p_match_id uuid, p_seen_score1 int, p_seen_score2 int, p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  m public.matches;
  r public.matches := jsonb_populate_record(NULL::public.matches, p_result);
  v_result text := 'saved';
  v_next uuid;
BEGIN
  SELECT * INTO m FROM public.matches WHERE id = p_match_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This match is gone.'; END IF;
  IF m.status = 'completed' THEN v_result := 'over_already';
  ELSIF (m.team1_score, m.team2_score) IS DISTINCT FROM (p_seen_score1, p_seen_score2) THEN v_result := 'score_differs';
  END IF;
  IF v_result <> 'score_differs' THEN
    -- The function of today; on a match that is over it only finds (or sets up) the next one
    v_next := public.finish_match(p_match_id, r.is_draw, r.winner_team_id, r.draw_resolved_by, r.penalties_team1, r.penalties_team2,
      r.timer_elapsed_seconds, r.period_seconds::int[], (p_result ->> 'next_team1')::uuid, (p_result ->> 'next_team2')::uuid,
      ARRAY(SELECT jsonb_array_elements_text(p_result -> 'next_queue')::uuid));
  END IF;
  SELECT * INTO m FROM public.matches WHERE id = p_match_id;
  RETURN jsonb_build_object('result', v_result, 'next_match_id', v_next, 'match', to_jsonb(m));
END $$;

REVOKE ALL ON FUNCTION public.swap_players(uuid, uuid, uuid, uuid, uuid, uuid, int, int, timestamptz), public.undo_match_event(uuid, uuid),
  public.set_match_clock(uuid, jsonb, jsonb), public.end_match(uuid, int, int, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.swap_players(uuid, uuid, uuid, uuid, uuid, uuid, int, int, timestamptz), public.undo_match_event(uuid, uuid),
  public.set_match_clock(uuid, jsonb, jsonb), public.end_match(uuid, int, int, jsonb) TO authenticated;

-- ===== A match never ends with a winner its score doesn't have, whatever app ends it
-- A phone with an old score would otherwise do that through finish_match. The app of today shows the message
-- and has to be loaded again. Not for a correction by hand: that isn't the end of a match.
CREATE FUNCTION public.result_fits_score()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND OLD.status <> 'completed' AND NEW.status = 'completed'
     AND (NEW.is_draw IS DISTINCT FROM (NEW.team1_score = NEW.team2_score)
          OR (NOT NEW.is_draw AND NEW.winner_team_id IS DISTINCT FROM
              CASE WHEN NEW.team1_score > NEW.team2_score THEN NEW.team1_id ELSE NEW.team2_id END)) THEN
    RAISE EXCEPTION 'The score is % to % now. Reload the page and end the match again.', NEW.team1_score, NEW.team2_score;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER matches_result_fits_score BEFORE UPDATE OF status ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.result_fits_score();

-- ===== A goal or card recorded at the pitch that arrives after the end of its match is refused
-- A phone recording a match always sends the clock (elapsed_seconds); the session page, where the coach
-- corrects a finished match by hand, never does. So this works for old app versions too. Not for swaps:
-- an old app has moved the players by then, and a swap that isn't on the timeline helps nobody.
CREATE FUNCTION public.refuse_late_events()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_status public.match_status;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR NEW.elapsed_seconds IS NULL OR NEW.event_type = 'swap' THEN RETURN NEW; END IF;
  SELECT status INTO v_status FROM public.matches WHERE id = NEW.match_id FOR NO KEY UPDATE;
  -- One that is there already is let through to its "duplicate key": the phone only missed the answer
  IF v_status = 'completed' AND NOT EXISTS (SELECT 1 FROM public.match_events WHERE id = NEW.id) THEN
    RAISE EXCEPTION 'This match is over: correct it on the booking''s page.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER match_events_refuse_late BEFORE INSERT ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION public.refuse_late_events();
