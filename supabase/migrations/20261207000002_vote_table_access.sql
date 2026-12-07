-- Ballots and vote links are used through the vote functions (20261207000001), so the vote tables no longer
-- need to be open to visitors.
--
-- Only applied after the app that uses the functions is live and while no vote is open: a page of the
-- older version could not load or save after this. Undo: scripts/vote-access/rollback.sql.
--
-- Visitors: no access to award_votes or award_vote_entries (the vote page and the league of a vote link
--   come from vote_page and cast_vote).
-- The coach (and the superadmin): sees their league's votes as before, and reads each ballot's choice,
--   time and vote, but never the voter's id (a column privilege). The coach may delete ballots, for a
--   reset, but not add or change them: ballots only arrive through cast_vote.
-- Another admin: sees nothing of someone else's votes (links included).

-- ===== award_vote_entries (ballots)
DROP POLICY IF EXISTS "public vote" ON public.award_vote_entries;
DROP POLICY IF EXISTS "league read" ON public.award_vote_entries;
DROP POLICY IF EXISTS "owner write" ON public.award_vote_entries;
CREATE POLICY "owner read" ON public.award_vote_entries FOR SELECT TO authenticated
  USING (public.owns_league(league_id) OR public.is_superadmin());
CREATE POLICY "owner delete" ON public.award_vote_entries FOR DELETE TO authenticated
  USING (public.owns_league(league_id));

REVOKE ALL ON public.award_vote_entries FROM anon, authenticated;
GRANT SELECT (id, award_vote_id, player_id, league_id, created_at) ON public.award_vote_entries TO authenticated;
GRANT DELETE ON public.award_vote_entries TO authenticated;

-- ===== award_votes (the votes and their link tokens)
DROP POLICY IF EXISTS "league read" ON public.award_votes;
CREATE POLICY "league read" ON public.award_votes FOR SELECT TO authenticated
  USING (public.owns_league(league_id) OR public.is_superadmin());

REVOKE ALL ON public.award_votes FROM anon;
