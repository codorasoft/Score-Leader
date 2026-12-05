-- PROTOTYPE, NOT DEPLOYED. Not a migration: nothing here is picked up by `supabase db push`.
-- EVIDENCE FOR AN EARLIER VERSION OF THE DESIGN, kept as it was tested. DO NOT BUILD FROM THIS FILE.
-- The design that counts is docs/superpowers/specs/2026-12-04-match-sync-design.md, section 8.
--
-- Known flaws, found by the independent review and not repaired here:
--   M1  Opening a match that hasn't started takes it without a tap (acquire_match_lease). A coach who only
--       looks sends another coach's older app away.
--   M2  Goals, cards and interceptions don't say which team the player was in. "Count it" (adopts) credits
--       the team he is in now, and takes type and player from the new command instead of the refused one.
--   M3  (in the rules for the app) An HTTP error was allowed to set a command aside. Only an answer written
--       by the function may do that.
--   M4  Commands for a match the server never saw are refused for good (match_gone) and not even kept;
--       not_enabled and not_allowed hold the queue without a way out.
--   M5  seq refuses: two tabs of one browser that take the same number lose a real goal (seq_reused).
--   S2  The first command of a match has no earliest time, and a counted one none at all: a phone an hour
--       slow starts the clock an hour ago.
--   S3  A released lease is given to any phone whose renewal comes by, without a person.
--   Also: a missing or too old v is held for ever; a taken nextMatchId makes the end of a match "invalid" for
--   good; match_gone and not_allowed tell a league owner whether a match id exists; "match_finished" is
--   answered before "off"; a switch between the four requests of an old app's swap leaves uneven teams.
--
-- Needs 1-score-from-events.sql. Undone by earlier-commands-rollback.sql.

-- Not in the API's schemas: what only the functions below may call
CREATE SCHEMA match_sync;
GRANT USAGE ON SCHEMA match_sync TO authenticated;

-- ===== Tables

-- Who writes this match: older app versions straight into the tables, or commands. Never both.
ALTER TABLE public.matches
  ADD COLUMN recorded_by text NOT NULL DEFAULT 'direct' CHECK (recorded_by IN ('direct', 'commands'));

-- The switch per league. Not a column of `leagues`: an owner may update his own row there.
CREATE TABLE public.match_sync_leagues (
  league_id uuid PRIMARY KEY REFERENCES public.leagues(id) ON DELETE CASCADE,
  enabled_at timestamptz NOT NULL DEFAULT now()
);

-- A person who may record without owning the league: all of it, one session, or one match
CREATE TABLE public.league_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid REFERENCES public.sessions(id) ON DELETE CASCADE,
  match_id uuid REFERENCES public.matches(id) ON DELETE CASCADE,
  expires_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX league_members_user_id_idx ON public.league_members (user_id, league_id);

-- The device recording a match. The row stays after the match: an epoch is never used twice.
CREATE TABLE public.match_leases (
  match_id uuid PRIMARY KEY REFERENCES public.matches(id) ON DELETE CASCADE,
  epoch int NOT NULL,
  user_id uuid NOT NULL,
  device_id uuid NOT NULL,
  device_label text NOT NULL CHECK (char_length(device_label) <= 60),
  granted_at timestamptz NOT NULL,
  seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  released boolean NOT NULL DEFAULT false
);

-- Every command that was decided, accepted or refused, exactly as it arrived
CREATE TABLE public.match_commands (
  match_id uuid NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  command_id uuid NOT NULL,
  league_id uuid NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  device_id uuid NOT NULL,
  seq int NOT NULL CHECK (seq > 0),
  body jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('accepted', 'refused')),
  reason text,
  effect jsonb,
  -- When it happened, as the server sees it
  at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  state_version bigint NOT NULL,
  -- The refused command a person decided to count after all
  adopts uuid,
  PRIMARY KEY (match_id, command_id),
  UNIQUE (match_id, device_id, seq)
);
-- A refused command can be counted once, whoever decides it
CREATE UNIQUE INDEX match_commands_adopts_once ON public.match_commands (match_id, adopts)
  WHERE adopts IS NOT NULL AND status = 'accepted';

-- ===== Who may record

CREATE FUNCTION public.can_record_match(p_match_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.matches m
    WHERE m.id = p_match_id AND (
      public.owns_league(m.league_id)
      OR (public.league_is_available(m.league_id) AND EXISTS (
        SELECT 1 FROM public.league_members r
        WHERE r.user_id = auth.uid() AND r.league_id = m.league_id
          AND (r.session_id IS NULL OR r.session_id = m.session_id)
          AND (r.match_id IS NULL OR r.match_id = m.id)
          AND r.revoked_at IS NULL AND (r.expires_at IS NULL OR r.expires_at > now())
      ))
    )
  )
$$;
REVOKE ALL ON FUNCTION public.can_record_match(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_record_match(uuid) TO authenticated;

ALTER TABLE public.match_sync_leagues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.league_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_commands ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.match_sync_leagues, public.league_members, public.match_leases, public.match_commands FROM anon, authenticated;
GRANT SELECT ON public.match_commands, public.match_leases TO authenticated;
CREATE POLICY "recorder read" ON public.match_commands FOR SELECT TO authenticated USING (public.can_record_match(match_id));
CREATE POLICY "recorder read" ON public.match_leases FOR SELECT TO authenticated USING (public.can_record_match(match_id));
GRANT SELECT, INSERT, UPDATE ON public.league_members TO authenticated;
CREATE POLICY "owner" ON public.league_members FOR ALL TO authenticated
  USING (public.owns_league(league_id)) WITH CHECK (public.owns_league(league_id));

-- ===== The guard: a match recorded with commands takes no direct writes from an app

-- Looks, and only if the match still seems free locks it and looks again.
-- Without the lock, an insert that arrives while the match is being switched reads the old value, waits
-- for its foreign key, and then goes through. Without the first look, a swap or undo (which holds the
-- app's own row already) waits for the match while the recorder holds it and wants that row: a deadlock.
CREATE FUNCTION match_sync.refuse_direct_write(p_match_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by text;
  v_league uuid;
BEGIN
  SELECT recorded_by, league_id INTO v_by, v_league FROM public.matches WHERE id = p_match_id;
  IF v_by = 'direct' THEN
    -- Not switched on for this league: no lock, nothing changes for it
    IF NOT EXISTS (SELECT 1 FROM public.match_sync_leagues WHERE league_id = v_league) THEN RETURN; END IF;
    SELECT recorded_by INTO v_by FROM public.matches WHERE id = p_match_id FOR NO KEY UPDATE;
  END IF;
  IF v_by = 'commands' THEN
    -- Answered as 503: every app version keeps such a change on the phone instead of dropping it
    RAISE EXCEPTION USING ERRCODE = 'PT503', MESSAGE = 'This match is recorded with a newer version of the app. Reload the page.';
  END IF;
END $$;
REVOKE ALL ON FUNCTION match_sync.refuse_direct_write(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION match_sync.refuse_direct_write(uuid) TO authenticated;

-- Runs with the rights of whoever writes, so that current_user tells an app from the functions below
CREATE FUNCTION match_sync.guard_direct_writes()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_match uuid;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_TABLE_NAME = 'matches' THEN
    IF TG_OP = 'UPDATE' THEN PERFORM match_sync.refuse_direct_write(OLD.id); END IF;
    IF NEW.recorded_by <> 'direct' THEN RAISE EXCEPTION 'recorded_by cannot be set'; END IF;
  ELSIF TG_TABLE_NAME = 'match_events' THEN
    IF TG_OP <> 'DELETE' THEN PERFORM match_sync.refuse_direct_write(NEW.match_id); END IF;
    IF TG_OP <> 'INSERT' THEN PERFORM match_sync.refuse_direct_write(OLD.match_id); END IF;
  ELSE -- team_players: a swap
    FOR v_match IN SELECT m.id FROM public.matches m JOIN public.teams t ON t.session_id = m.session_id
                   WHERE t.id = OLD.team_id AND m.status <> 'completed' LOOP
      PERFORM match_sync.refuse_direct_write(v_match);
    END LOOP;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER a_guard_direct_writes BEFORE INSERT OR UPDATE ON public.matches
  FOR EACH ROW EXECUTE FUNCTION match_sync.guard_direct_writes();
CREATE TRIGGER a_guard_direct_writes BEFORE INSERT OR UPDATE OR DELETE ON public.match_events
  FOR EACH ROW EXECUTE FUNCTION match_sync.guard_direct_writes();
CREATE TRIGGER a_guard_direct_writes BEFORE UPDATE ON public.team_players
  FOR EACH ROW EXECUTE FUNCTION match_sync.guard_direct_writes();

-- ===== The lease

-- Opens a match for recording, and keeps it open (called every 20 s). Answers:
--   granted     this device records; every command carries this epoch
--   held        another device records. A person decides, and then p_take_over is true.
--   off         commands are not switched on for this league: record as before
--   refused     not_allowed, match_finished
CREATE FUNCTION public.acquire_match_lease(p_match_id uuid, p_device_id uuid, p_device_label text, p_take_over boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_match public.matches;
  v_lease public.match_leases;
  v_now timestamptz;
  v_switched boolean := false;
  v_mine boolean;
BEGIN
  IF public.can_record_match(p_match_id) THEN SELECT * INTO v_match FROM public.matches WHERE id = p_match_id FOR UPDATE; END IF;
  IF v_match.id IS NULL THEN RETURN '{"status": "refused", "reason": "not_allowed"}'; END IF;
  IF v_match.status = 'completed' THEN RETURN '{"status": "refused", "reason": "match_finished"}'; END IF;
  v_now := clock_timestamp();

  IF v_match.recorded_by = 'direct' THEN
    IF NOT EXISTS (SELECT 1 FROM public.match_sync_leagues WHERE league_id = v_match.league_id) THEN RETURN '{"status": "off"}'; END IF;
    -- Something was recorded without commands: a phone with an older version may still be at it
    IF NOT p_take_over AND (v_match.status <> 'pending' OR EXISTS (SELECT 1 FROM public.match_events WHERE match_id = p_match_id)) THEN
      RETURN '{"status": "held", "holder": {"olderApp": true}}';
    END IF;
    UPDATE public.matches SET recorded_by = 'commands' WHERE id = p_match_id RETURNING * INTO v_match;
    v_switched := true;
  END IF;

  SELECT * INTO v_lease FROM public.match_leases WHERE match_id = p_match_id;
  v_mine := v_lease.user_id = auth.uid() AND v_lease.device_id = p_device_id;
  IF NOT v_mine AND NOT v_switched AND NOT v_lease.released AND NOT p_take_over THEN
    RETURN jsonb_build_object('status', 'held', 'serverNow', v_now, 'holder', jsonb_build_object('label', v_lease.device_label,
      'sameAccount', v_lease.user_id = auth.uid(), 'seenAt', v_lease.seen_at, 'expired', v_lease.expires_at < v_now));
  END IF;

  -- The same device goes on with its epoch, however long it was away: nobody else recorded in between.
  -- After a time of direct writes it gets a new one, so that what it kept from before is not applied.
  IF v_mine AND NOT v_switched THEN
    UPDATE public.match_leases SET seen_at = v_now, expires_at = v_now + interval '60 seconds', released = false, device_label = left(p_device_label, 60)
     WHERE match_id = p_match_id RETURNING * INTO v_lease;
  ELSE
    INSERT INTO public.match_leases AS l (match_id, epoch, user_id, device_id, device_label, granted_at, seen_at, expires_at)
    VALUES (p_match_id, 1, auth.uid(), p_device_id, left(p_device_label, 60), v_now, v_now, v_now + interval '60 seconds')
    ON CONFLICT (match_id) DO UPDATE SET epoch = l.epoch + 1, user_id = EXCLUDED.user_id, device_id = EXCLUDED.device_id,
      device_label = EXCLUDED.device_label, granted_at = v_now, seen_at = v_now, expires_at = EXCLUDED.expires_at, released = false
    RETURNING * INTO v_lease;
  END IF;

  RETURN jsonb_build_object('status', 'granted', 'epoch', v_lease.epoch, 'expiresAt', v_lease.expires_at, 'serverNow', v_now,
    'stateVersion', v_match.state_version,
    'lastSeq', (SELECT coalesce(max(seq), 0) FROM public.match_commands WHERE match_id = p_match_id AND device_id = p_device_id),
    -- What other devices sent too late and nobody has counted yet
    'toReview', (SELECT count(*) FROM public.match_commands c
                 WHERE c.match_id = p_match_id AND c.reason = 'taken_over' AND c.body ->> 'type' IN ('goal', 'own_goal', 'card', 'interception', 'swap', 'undo')
                   AND NOT EXISTS (SELECT 1 FROM public.match_commands a WHERE a.match_id = c.match_id AND a.adopts = c.command_id AND a.status = 'accepted')));
END $$;

-- The recorder is done and has nothing waiting: the next device isn't asked
CREATE FUNCTION public.release_match_lease(p_match_id uuid, p_device_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.match_leases SET released = true WHERE match_id = p_match_id AND device_id = p_device_id AND user_id = auth.uid()
$$;

-- ===== The rules of the game in SQL (src/utils/matchRotation.ts; earlier-commands.check.mjs compares the two)

CREATE FUNCTION match_sync.decide_match(m public.matches, s public.sessions, p_penalties1 int, p_penalties2 int,
  OUT is_draw boolean, OUT winner uuid, OUT resolved_by text, OUT needs_penalties boolean)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  needs_penalties := false;
  is_draw := m.team1_score = m.team2_score;
  IF NOT is_draw THEN
    winner := CASE WHEN m.team1_score > m.team2_score THEN m.team1_id ELSE m.team2_id END;
    resolved_by := CASE WHEN m.period >= 3 THEN 'extra_time' END;
  ELSIF s.penalties OR (s.draw_rule = 'stay' AND m.match_number = 1) THEN
    IF p_penalties1 IS NULL OR p_penalties2 IS NULL OR p_penalties1 = p_penalties2 THEN
      needs_penalties := true;
    ELSE
      winner := CASE WHEN p_penalties1 > p_penalties2 THEN m.team1_id ELSE m.team2_id END;
      resolved_by := 'penalties';
    END IF;
  ELSIF s.draw_rule = 'stay' THEN
    winner := m.team2_id;
    resolved_by := 'late_team';
  END IF;
END $$;

CREATE FUNCTION match_sync.next_match_after(m public.matches, p_winner uuid, OUT team1 uuid, OUT team2 uuid, OUT waiting uuid[])
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  q uuid[] := CASE WHEN cardinality(m.queue) > 0 THEN m.queue WHEN m.waiting_team_id IS NOT NULL THEN ARRAY[m.waiting_team_id] ELSE '{}' END;
  loser uuid := CASE WHEN p_winner = m.team1_id THEN m.team2_id ELSE m.team1_id END;
BEGIN
  IF p_winner IS NULL THEN
    IF cardinality(q) = 0 THEN team1 := m.team1_id; team2 := m.team2_id; waiting := '{}';
    ELSIF cardinality(q) = 1 THEN team1 := q[1]; team2 := m.team1_id; waiting := ARRAY[m.team2_id];
    ELSE team1 := q[1]; team2 := q[2]; waiting := q[3:] || m.team1_id || m.team2_id; END IF;
  ELSIF cardinality(q) = 0 THEN team1 := p_winner; team2 := loser; waiting := '{}';
  ELSE team1 := p_winner; team2 := q[1]; waiting := q[2:] || loser; END IF;
END $$;

-- ===== One command. The match row is locked by the caller. Returns { "reason": … } or { "effect": … }.

CREATE FUNCTION match_sync.apply_one(p_match_id uuid, c jsonb, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m public.matches;
  s public.sessions;
  p jsonb := coalesce(c -> 'payload', '{}');
  v_id uuid := (c ->> 'commandId')::uuid;
  v_type text := c ->> 'type';
  v_adopting boolean := p ->> 'adopts' IS NOT NULL;
  v_clock int; v_elapsed int; v_period smallint; v_event public.match_events; v_partner public.match_events;
  v_a uuid; v_b uuid; v_team_a uuid; v_team_b uuid; v_team uuid; v_kind text;
  v_seconds smallint[]; v_result record; v_next record; v_next_id uuid;
BEGIN
  SELECT * INTO m FROM public.matches WHERE id = p_match_id;
  IF m.status = 'completed' THEN RETURN '{"reason": "match_finished"}'; END IF;
  SELECT * INTO s FROM public.sessions WHERE id = m.session_id;
  -- The clock the server has for that moment
  v_clock := m.timer_elapsed_seconds + CASE WHEN m.timer_status = 'running' THEN greatest(0, floor(extract(epoch FROM p_at - m.timer_started_at)))::int ELSE 0 END;

  -- What the coach saw at the tap, but never more than has been played. A refused command counted later
  -- keeps its own period, clock and place on the timeline.
  IF v_adopting THEN
    SELECT at INTO p_at FROM public.match_commands WHERE match_id = m.id AND command_id = (p ->> 'adopts')::uuid;
    v_period := coalesce((c -> 'clock' ->> 'period')::smallint, m.period);
    v_elapsed := (c -> 'clock' ->> 'elapsedSeconds')::int;
  ELSE
    v_period := m.period;
    v_elapsed := least((c -> 'clock' ->> 'elapsedSeconds')::int, v_clock + 5);
  END IF;

  IF v_type IN ('goal', 'own_goal', 'card', 'interception') THEN
    -- Saved by an older app version under the same id before the match was switched
    IF EXISTS (SELECT 1 FROM public.match_events WHERE id = v_id AND match_id = m.id) THEN RETURN '{"effect": {"none": true}}'; END IF;
    IF m.timer_status = 'stopped' AND NOT v_adopting THEN RETURN '{"reason": "clock_not_running"}'; END IF;
    IF v_type = 'card' AND NOT public.league_has_feature(m.league_id, 'cards') THEN RETURN '{"reason": "feature_off"}'; END IF;
    v_a := (p ->> 'playerId')::uuid;
    SELECT team_id INTO v_team_a FROM public.team_players WHERE player_id = v_a AND team_id IN (m.team1_id, m.team2_id);
    IF NOT FOUND THEN RETURN '{"reason": "player_not_playing"}'; END IF;
    -- An own goal names the player and counts for the other team
    v_team := CASE WHEN v_type <> 'own_goal' THEN v_team_a WHEN v_team_a = m.team1_id THEN m.team2_id ELSE m.team1_id END;
    v_b := (p ->> 'assistId')::uuid;
    IF v_type = 'goal' AND v_b IS NOT NULL AND (v_b = v_a OR NOT EXISTS (SELECT 1 FROM public.team_players WHERE player_id = v_b AND team_id = v_team)) THEN
      RETURN '{"reason": "assist_not_possible"}';
    END IF;
    IF v_type = 'card' AND coalesce(p ->> 'card', '') NOT IN ('yellow', 'red') THEN RETURN '{"reason": "invalid"}'; END IF;
    v_kind := CASE WHEN v_type = 'goal' AND (p ->> 'penalty')::boolean THEN 'penalty_goal' WHEN v_type = 'card' THEN (p ->> 'card') || '_card' ELSE v_type END;
    INSERT INTO public.match_events (id, match_id, player_id, team_id, event_type, period, elapsed_seconds, minute, created_at, suspension_minutes, suspension_started_at)
    VALUES (v_id, m.id, v_a, v_team, v_kind::public.event_type, v_period, v_elapsed, v_elapsed / 60, p_at,
            (p ->> 'suspensionMinutes')::int, CASE WHEN p ->> 'suspensionMinutes' IS NOT NULL THEN p_at END);
    IF v_type = 'goal' AND v_b IS NOT NULL THEN
      INSERT INTO public.match_events (match_id, player_id, team_id, event_type, related_event_id, period, elapsed_seconds, minute, created_at)
      VALUES (m.id, v_b, v_team, 'assist', v_id, v_period, v_elapsed, v_elapsed / 60, p_at);
    END IF;
    RETURN jsonb_build_object('effect', jsonb_build_object('eventId', v_id, 'teamId', v_team));

  ELSIF v_type = 'swap' THEN
    IF NOT public.league_has_feature(m.league_id, 'swaps') THEN RETURN '{"reason": "feature_off"}'; END IF;
    v_a := (p ->> 'playerA')::uuid; v_b := (p ->> 'playerB')::uuid;
    v_team_a := (p ->> 'teamA')::uuid; v_team_b := (p ->> 'teamB')::uuid;
    PERFORM 1 FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
      WHERE t.session_id = m.session_id AND tp.player_id IN (v_a, v_b) ORDER BY tp.player_id FOR UPDATE OF tp;
    -- The phone says where it saw the two players. If they aren't there any more, its swap makes no sense.
    IF v_a = v_b OR v_team_a = v_team_b OR 2 <> (
      SELECT count(*) FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
      WHERE t.session_id = m.session_id AND (tp.player_id, tp.team_id) IN ((v_a, v_team_a), (v_b, v_team_b))) THEN
      RETURN '{"reason": "swap_outdated"}';
    END IF;
    UPDATE public.team_players SET team_id = v_team_b WHERE player_id = v_a AND team_id = v_team_a;
    UPDATE public.team_players SET team_id = v_team_a WHERE player_id = v_b AND team_id = v_team_b;
    IF m.timer_status = 'stopped' THEN v_elapsed := NULL; END IF;
    INSERT INTO public.match_events (id, match_id, player_id, team_id, event_type, related_event_id, period, elapsed_seconds, minute, created_at) VALUES
      (v_id, m.id, v_a, v_team_b, 'swap', NULL, v_period, v_elapsed, v_elapsed / 60, p_at),
      (gen_random_uuid(), m.id, v_b, v_team_a, 'swap', v_id, v_period, v_elapsed, v_elapsed / 60, p_at);
    RETURN jsonb_build_object('effect', jsonb_build_object('eventId', v_id));

  ELSIF v_type = 'undo' THEN
    SELECT * INTO v_event FROM public.match_events WHERE id = (p ->> 'target')::uuid AND match_id = m.id;
    IF NOT FOUND THEN
      -- Taken back already, or never counted: it isn't there, which is what was asked for
      IF EXISTS (
        SELECT 1 FROM public.match_commands
        WHERE match_id = m.id AND (
          (command_id = (p ->> 'target')::uuid AND (status = 'refused' OR body ->> 'type' IN ('goal', 'own_goal', 'card', 'interception', 'swap')))
          OR (status = 'accepted' AND body ->> 'type' = 'undo' AND body -> 'payload' ->> 'target' = p ->> 'target'))
      ) THEN RETURN '{"effect": {"none": true}}'; END IF;
      RETURN '{"reason": "event_unknown"}';
    END IF;
    IF v_event.related_event_id IS NOT NULL THEN RETURN '{"reason": "not_undoable"}'; END IF;
    IF v_event.event_type = 'swap' THEN
      SELECT * INTO v_partner FROM public.match_events WHERE related_event_id = v_event.id AND event_type = 'swap';
      PERFORM 1 FROM public.team_players tp JOIN public.teams t ON t.id = tp.team_id
        WHERE t.session_id = m.session_id AND tp.player_id IN (v_event.player_id, v_partner.player_id) ORDER BY tp.player_id FOR UPDATE OF tp;
      -- Only while both players are still where this swap put them
      IF 2 <> (SELECT count(*) FROM public.team_players WHERE (player_id, team_id) IN ((v_event.player_id, v_event.team_id), (v_partner.player_id, v_partner.team_id))) THEN
        RETURN '{"reason": "later_swap"}';
      END IF;
      UPDATE public.team_players SET team_id = v_partner.team_id WHERE player_id = v_event.player_id AND team_id = v_event.team_id;
      UPDATE public.team_players SET team_id = v_event.team_id WHERE player_id = v_partner.player_id AND team_id = v_partner.team_id;
    END IF;
    DELETE FROM public.match_events WHERE related_event_id = v_event.id;
    DELETE FROM public.match_events WHERE id = v_event.id;
    RETURN jsonb_build_object('effect', jsonb_build_object('removed', to_jsonb(v_event)));

  ELSIF v_type = 'clock_start' THEN
    IF m.timer_status = 'running' THEN RETURN '{"effect": {"none": true}}'; END IF;
    IF m.period = 5 OR cardinality(m.period_seconds) >= m.period THEN RETURN '{"reason": "period_over"}'; END IF;
    UPDATE public.matches SET timer_status = 'running', timer_started_at = p_at, status = 'active' WHERE id = m.id;

  ELSIF v_type = 'clock_pause' THEN
    IF m.timer_status <> 'running' THEN RETURN '{"effect": {"none": true}}'; END IF;
    UPDATE public.matches SET timer_status = 'paused', timer_started_at = NULL, timer_elapsed_seconds = v_clock WHERE id = m.id;

  ELSIF v_type = 'period_end' THEN
    IF m.timer_status = 'stopped' THEN RETURN '{"effect": {"none": true}}'; END IF;
    UPDATE public.matches SET timer_status = 'stopped', timer_started_at = NULL, timer_elapsed_seconds = v_clock,
      period_seconds = period_seconds || v_clock::smallint WHERE id = m.id;

  ELSIF v_type = 'period_start' THEN
    IF (p ->> 'period')::int NOT BETWEEN m.period + 1 AND 4 OR cardinality(m.period_seconds) < m.period THEN RETURN '{"reason": "period_over"}'; END IF;
    v_seconds := m.period_seconds;
    WHILE cardinality(v_seconds) < (p ->> 'period')::int - 1 LOOP v_seconds := v_seconds || 0::smallint; END LOOP;
    UPDATE public.matches SET period = (p ->> 'period')::int, period_seconds = v_seconds, timer_elapsed_seconds = 0,
      timer_status = 'running', timer_started_at = p_at, status = 'active' WHERE id = m.id;

  ELSIF v_type = 'finish' THEN
    -- The coach ended the match on the score he saw. With another one he has to look first.
    IF (p ->> 'team1Score')::int IS DISTINCT FROM m.team1_score OR (p ->> 'team2Score')::int IS DISTINCT FROM m.team2_score THEN
      RETURN '{"reason": "score_differs"}';
    END IF;
    SELECT * INTO v_result FROM match_sync.decide_match(m, s, (p ->> 'penalties1')::int, (p ->> 'penalties2')::int);
    IF v_result.needs_penalties THEN RETURN '{"reason": "needs_penalties"}'; END IF;
    UPDATE public.matches SET status = 'completed', timer_status = 'stopped', timer_started_at = NULL, timer_elapsed_seconds = v_clock,
      period_seconds = CASE WHEN m.period <= 4 AND cardinality(m.period_seconds) < m.period THEN m.period_seconds || v_clock::smallint ELSE m.period_seconds END,
      is_draw = v_result.is_draw, winner_team_id = v_result.winner, draw_resolved_by = v_result.resolved_by,
      penalties_team1 = CASE WHEN v_result.resolved_by = 'penalties' THEN (p ->> 'penalties1')::int END,
      penalties_team2 = CASE WHEN v_result.resolved_by = 'penalties' THEN (p ->> 'penalties2')::int END
     WHERE id = m.id;
    SELECT id INTO v_next_id FROM public.matches WHERE session_id = m.session_id AND match_number = m.match_number + 1;
    IF v_next_id IS NULL THEN
      SELECT * INTO v_next FROM match_sync.next_match_after(m, v_result.winner);
      -- The phone chose the id, so without signal it can go on to the next match under epoch 1
      INSERT INTO public.matches (id, session_id, match_number, period, team1_id, team2_id, queue, waiting_team_id, status, recorded_by)
      VALUES ((p ->> 'nextMatchId')::uuid, m.session_id, m.match_number + 1, 1, v_next.team1, v_next.team2, v_next.waiting, v_next.waiting[1], 'pending', 'commands')
      RETURNING id INTO v_next_id;
      INSERT INTO public.match_leases (match_id, epoch, user_id, device_id, device_label, granted_at, seen_at, expires_at)
      SELECT v_next_id, 1, user_id, device_id, device_label, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '60 seconds'
      FROM public.match_leases WHERE match_id = m.id;
    END IF;
    RETURN jsonb_build_object('effect', jsonb_build_object('nextMatchId', v_next_id, 'winner', v_result.winner, 'isDraw', v_result.is_draw));

  ELSE
    RETURN '{"reason": "invalid"}';
  END IF;
  RETURN '{"effect": {}}';
END $$;

-- ===== The one door for an app

-- p_commands: 1 to 50 commands of one match and one device, in order. Answers one result per command:
--   accepted    done
--   duplicate   decided before, with that decision in "original": nothing was done now
--   refused     decided, never to be sent again: for a person to look at
--   deferred    nothing was decided: keep it, and everything after it, and send it again later
CREATE FUNCTION public.apply_match_commands(p_commands jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_match_id uuid := (p_commands -> 0 ->> 'matchId')::uuid;
  v_league uuid := (p_commands -> 0 ->> 'leagueId')::uuid;
  v_device uuid := (p_commands -> 0 ->> 'deviceId')::uuid;
  m public.matches;
  v_lease public.match_leases;
  v_old public.match_commands;
  c jsonb; v_all text; v_stop text; v_outcome jsonb; v_reason text; v_last int; v_seq int; v_last_at timestamptz; v_happened timestamptz; v_at timestamptz; v_adopts uuid;
  v_results jsonb := '[]';
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'sign in'; END IF;
  IF jsonb_array_length(p_commands) NOT BETWEEN 1 AND 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_commands) e
    WHERE (e ->> 'matchId')::uuid IS DISTINCT FROM v_match_id OR (e ->> 'deviceId')::uuid IS DISTINCT FROM v_device
       OR (e ->> 'leagueId')::uuid IS DISTINCT FROM v_league OR (e ->> 'commandId')::uuid IS NULL OR (e ->> 'seq')::int IS NULL
       OR length(e::text) > 4000
  ) THEN RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '1 to 50 commands of one match and one device, each up to 4000 characters'; END IF;

  -- The lock: from here on one list of commands at a time for this match, and no goal, undo or end in between
  IF public.can_record_match(v_match_id) THEN SELECT * INTO m FROM public.matches WHERE id = v_match_id AND league_id = v_league FOR UPDATE; END IF;
  IF m.id IS NULL THEN
    -- The same answer for somebody else's match and for none, except to the league's owner
    v_all := CASE WHEN public.owns_league(v_league) AND NOT EXISTS (SELECT 1 FROM public.matches WHERE id = v_match_id) THEN 'match_gone' ELSE 'not_allowed' END;
    RETURN jsonb_build_object('serverNow', clock_timestamp(), 'results', (
      SELECT jsonb_agg(jsonb_build_object('commandId', e ->> 'commandId', 'status', CASE v_all WHEN 'match_gone' THEN 'refused' ELSE 'deferred' END, 'reason', v_all))
      FROM jsonb_array_elements(p_commands) e));
  END IF;

  SELECT * INTO v_lease FROM public.match_leases WHERE match_id = m.id;
  SELECT coalesce(max(seq), 0) INTO v_last FROM public.match_commands WHERE match_id = m.id AND device_id = v_device;
  SELECT max(at) INTO v_last_at FROM public.match_commands WHERE match_id = m.id AND status = 'accepted';
  IF m.recorded_by <> 'commands' THEN v_stop := 'not_enabled'; END IF;

  FOR c IN SELECT value FROM jsonb_array_elements(p_commands) LOOP
    IF v_stop IS NOT NULL THEN
      v_results := v_results || jsonb_build_object('commandId', c ->> 'commandId', 'status', 'deferred', 'reason', v_stop);
      CONTINUE;
    END IF;
    v_seq := (c ->> 'seq')::int;

    SELECT * INTO v_old FROM public.match_commands WHERE match_id = m.id AND command_id = (c ->> 'commandId')::uuid;
    IF FOUND THEN
      v_results := v_results || CASE WHEN v_old.body = c AND v_old.user_id = v_user
        THEN jsonb_build_object('commandId', v_old.command_id, 'status', 'duplicate', 'original',
               jsonb_build_object('status', v_old.status, 'reason', v_old.reason, 'effect', v_old.effect, 'stateVersion', v_old.state_version))
        ELSE jsonb_build_object('commandId', v_old.command_id, 'status', 'refused', 'reason', 'id_reused') END;
      CONTINUE;
    END IF;
    IF c ->> 'v' IS DISTINCT FROM '1' THEN v_stop := 'unsupported_version';
    ELSIF v_seq > v_last + 1 THEN v_stop := 'seq_gap';
    END IF;
    IF v_stop IS NOT NULL THEN
      v_results := v_results || jsonb_build_object('commandId', c ->> 'commandId', 'status', 'deferred', 'reason', v_stop, 'expectedSeq', v_last + 1);
      v_stop := 'after_deferred';
      CONTINUE;
    END IF;
    IF v_seq <= v_last THEN
      v_results := v_results || jsonb_build_object('commandId', c ->> 'commandId', 'status', 'refused', 'reason', 'seq_reused');
      CONTINUE;
    END IF;

    v_outcome := NULL; v_adopts := NULL;
    v_happened := clock_timestamp(); v_at := v_happened;
    BEGIN
      -- The phone's time, but not in the future, and for a command that counts not before what was recorded
      -- last. One that came too late keeps its own time: the new recorder may have gone on long since.
      v_happened := least(clock_timestamp(), (c ->> 'occurredAt')::timestamptz);
      v_at := least(clock_timestamp(), greatest(v_happened, v_last_at + interval '1 millisecond'));
      v_adopts := (c -> 'payload' ->> 'adopts')::uuid;
      v_reason := CASE
        WHEN c ->> 'type' = 'lost' THEN NULL
        WHEN (c ->> 'leaseEpoch')::int BETWEEN 1 AND v_lease.epoch - 1 THEN 'taken_over'
        WHEN (c ->> 'leaseEpoch')::int IS DISTINCT FROM v_lease.epoch OR (v_lease.user_id, v_lease.device_id) IS DISTINCT FROM (v_user, v_device) THEN 'no_lease'
        WHEN v_adopts IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.match_commands WHERE match_id = m.id AND command_id = v_adopts AND reason = 'taken_over') THEN 'nothing_to_adopt'
        WHEN v_adopts IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.match_commands WHERE match_id = m.id AND adopts = v_adopts AND status = 'accepted') THEN 'counted_already'
      END;
      IF v_reason IS NULL AND c ->> 'type' <> 'lost' THEN
        v_outcome := match_sync.apply_one(m.id, c, v_at);
        v_reason := v_outcome ->> 'reason';
      END IF;
    -- A value that can never be saved would come back as an error for ever. Everything else (a lock, a
    -- full disk) is an error for the whole list: nothing of it is kept and the phone sends it again.
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR raise_exception THEN
      v_reason := 'invalid';
    END;

    INSERT INTO public.match_commands (match_id, command_id, league_id, user_id, device_id, seq, body, status, reason, effect, at, state_version, adopts)
    SELECT m.id, (c ->> 'commandId')::uuid, m.league_id, v_user, v_device, v_seq, c, CASE WHEN v_reason IS NULL THEN 'accepted' ELSE 'refused' END,
           v_reason, v_outcome -> 'effect', CASE WHEN v_reason IS NULL THEN v_at ELSE v_happened END, state_version, v_adopts FROM public.matches WHERE id = m.id
    RETURNING * INTO v_old;
    v_last := v_seq;
    IF v_reason IS NULL THEN v_last_at := v_at; END IF;
    v_results := v_results || jsonb_strip_nulls(jsonb_build_object('commandId', v_old.command_id, 'status', v_old.status,
      'reason', v_old.reason, 'effect', v_old.effect, 'stateVersion', v_old.state_version));
  END LOOP;

  UPDATE public.match_leases SET seen_at = clock_timestamp(), expires_at = clock_timestamp() + interval '60 seconds'
   WHERE match_id = m.id AND user_id = v_user AND device_id = v_device;
  RETURN jsonb_build_object('serverNow', clock_timestamp(), 'epoch', v_lease.epoch, 'results', v_results,
    'match', (SELECT to_jsonb(x) FROM public.matches x WHERE x.id = m.id));
END $$;

REVOKE ALL ON FUNCTION public.apply_match_commands(jsonb), public.acquire_match_lease(uuid, uuid, text, boolean),
  public.release_match_lease(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_match_commands(jsonb), public.acquire_match_lease(uuid, uuid, text, boolean),
  public.release_match_lease(uuid, uuid) TO authenticated;

-- ===== Back to direct writes for a league (a support action, not for an app)
-- Finished matches stay guarded: a phone with an older version may still hold goals for one of them.

CREATE FUNCTION match_sync.switch_off(p_league_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.match_sync_leagues WHERE league_id = p_league_id;
  UPDATE public.matches SET recorded_by = 'direct' WHERE league_id = p_league_id AND recorded_by = 'commands' AND status <> 'completed';
$$;

-- Nothing in this schema is for an app, except what the guard needs
REVOKE ALL ON FUNCTION match_sync.switch_off(uuid), match_sync.apply_one(uuid, jsonb, timestamptz),
  match_sync.decide_match(public.matches, public.sessions, int, int), match_sync.next_match_after(public.matches, uuid) FROM PUBLIC;
