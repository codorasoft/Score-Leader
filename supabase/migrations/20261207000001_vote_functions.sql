-- The public vote page works through two functions, found by the vote link's token, instead of
-- reading and writing the vote tables itself. Additive: nothing is dropped or tightened here, so the
-- page of today keeps working until the app is switched over.
--
-- vote_page(token, voter): what the page needs for one vote: its award, whether it is open, its
--   nominees, and whether this voter has voted. Null when there is no such vote or its league is
--   unavailable. It never returns other voters' ids or any count.
-- cast_vote(token, voter, player): records one ballot and answers one of
--   saved | already | closed | not_found | not_nominated | full
--
-- Voting stays best effort: the link is the only gate and the voter id comes from the browser. The 500
-- ballot limit below only keeps the table small; it is not a promise of one vote per person.

CREATE OR REPLACE FUNCTION public.vote_page(p_token text, p_voter uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', v.id,
    'league_id', v.league_id,
    'award_type', v.award_type,
    'status', CASE WHEN v.status = 'open' AND public.league_has_feature(v.league_id, 'voting') THEN 'open' ELSE 'closed' END,
    'nominees', coalesce((SELECT jsonb_agg(n.player_id ORDER BY n.player_id) FROM public.award_vote_nominations n
                          WHERE n.award_vote_id = v.id), '[]'::jsonb),
    'voted', p_voter IS NOT NULL AND EXISTS (SELECT 1 FROM public.award_vote_entries e
                                             WHERE e.award_vote_id = v.id AND e.voter_fingerprint = p_voter::text))
  FROM public.award_votes v
  WHERE v.vote_token = p_token AND public.league_is_available(v.league_id)
$$;

CREATE OR REPLACE FUNCTION public.cast_vote(p_token text, p_voter uuid, p_player uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v public.award_votes%ROWTYPE;
BEGIN
  IF p_token IS NULL OR p_voter IS NULL OR p_player IS NULL THEN RETURN 'not_found'; END IF;
  -- The vote's row stays locked until this call ends, so two ballots at once are counted one after the other
  SELECT * INTO v FROM public.award_votes
  WHERE vote_token = p_token AND public.league_is_available(league_id)
  FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF v.status <> 'open' OR NOT public.league_has_feature(v.league_id, 'voting') THEN RETURN 'closed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.award_vote_nominations WHERE award_vote_id = v.id AND player_id = p_player) THEN
    RETURN 'not_nominated';
  END IF;
  -- A storage limit, far above any group: it never blocks a real voter
  IF (SELECT count(*) FROM public.award_vote_entries WHERE award_vote_id = v.id) >= 500 THEN RETURN 'full'; END IF;
  INSERT INTO public.award_vote_entries (award_vote_id, voter_fingerprint, player_id)
  VALUES (v.id, p_voter::text, p_player)
  ON CONFLICT (award_vote_id, voter_fingerprint) DO NOTHING;
  IF NOT FOUND THEN RETURN 'already'; END IF;
  RETURN 'saved';
END
$$;

REVOKE ALL ON FUNCTION public.vote_page(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cast_vote(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vote_page(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cast_vote(text, uuid, uuid) TO anon, authenticated;
