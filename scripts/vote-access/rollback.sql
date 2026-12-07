-- Puts the vote tables back as they were before 20261207000002_vote_table_access.sql: visitors may read votes and
-- ballots and add a ballot to an open vote, and the coach may read and write ballots as before. Run it when
-- the vote page or the coach's vote screen stops working after that migration. The vote functions stay.
--
-- Not a migration, so `supabase db push` never applies it. Run it with:
--   supabase db query --linked -f scripts/vote-access/rollback.sql
-- (it is one transaction: all of it or none).

BEGIN;

-- ===== award_vote_entries (ballots)
DROP POLICY IF EXISTS "owner read" ON public.award_vote_entries;
DROP POLICY IF EXISTS "owner delete" ON public.award_vote_entries;
DROP POLICY IF EXISTS "league read" ON public.award_vote_entries;
DROP POLICY IF EXISTS "owner write" ON public.award_vote_entries;
DROP POLICY IF EXISTS "public vote" ON public.award_vote_entries;

CREATE POLICY "league read" ON public.award_vote_entries FOR SELECT TO anon, authenticated
  USING (public.league_is_available(league_id) OR public.owns_league(league_id) OR public.is_superadmin());
CREATE POLICY "owner write" ON public.award_vote_entries FOR ALL TO authenticated
  USING (public.owns_league(league_id)) WITH CHECK (public.owns_league(league_id));
CREATE POLICY "public vote" ON public.award_vote_entries
  FOR INSERT TO anon
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.award_votes v
      WHERE v.id = award_vote_entries.award_vote_id AND v.status = 'open'
    )
    AND EXISTS (
      SELECT 1 FROM public.award_vote_nominations n
      WHERE n.award_vote_id = award_vote_entries.award_vote_id AND n.player_id = award_vote_entries.player_id
    )
    AND public.league_has_feature(league_id, 'voting')
    AND public.league_is_available(league_id)
  );

REVOKE ALL ON public.award_vote_entries FROM anon, authenticated;
GRANT ALL ON public.award_vote_entries TO anon, authenticated;

-- ===== award_votes
DROP POLICY IF EXISTS "league read" ON public.award_votes;
CREATE POLICY "league read" ON public.award_votes FOR SELECT TO anon, authenticated
  USING (public.league_is_available(league_id) OR public.owns_league(league_id) OR public.is_superadmin());

GRANT ALL ON public.award_votes TO anon;

COMMIT;
