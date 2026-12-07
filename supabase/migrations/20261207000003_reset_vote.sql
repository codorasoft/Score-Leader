-- The coach's "reset this vote": a new link and no ballots. The old link stops working and everyone may vote
-- again. Returns the new token, or null when the vote is not open or is not the caller's.
--
-- SECURITY INVOKER, so the rules for the coach decide who may: the update of award_votes and the delete of
-- ballots only match rows of a league the caller owns. Anyone else changes nothing and gets null.
-- A ballot being cast at the same moment is not lost to a half-done reset: cast_vote locks the vote's row, and
-- the update below needs the same lock, so each call finishes before the other starts; a call that waited
-- looks the vote up again by the old token and finds nothing.

CREATE OR REPLACE FUNCTION public.reset_vote(p_vote_id uuid)
RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  fresh text := left(replace(gen_random_uuid()::text, '-', ''), 12);   -- the shape of the app's own tokens
BEGIN
  UPDATE public.award_votes SET vote_token = fresh WHERE id = p_vote_id AND status = 'open';
  IF NOT FOUND THEN RETURN NULL; END IF;
  DELETE FROM public.award_vote_entries WHERE award_vote_id = p_vote_id;
  RETURN fresh;
END
$$;

REVOKE ALL ON FUNCTION public.reset_vote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_vote(uuid) TO authenticated;
