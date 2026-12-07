-- Removes the coach's reset function (20261207000003_reset_vote.sql). Run it only after the app without the
-- reset button is live again (a screen that still calls it would show "Could not reset the vote").
-- Not a migration, so `supabase db push` never applies it:
--   supabase db query --linked -f scripts/vote-access/rollback-reset-vote.sql
DROP FUNCTION IF EXISTS public.reset_vote(uuid);
