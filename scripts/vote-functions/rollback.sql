-- Rollback of Stage A: 20261207000001_vote_functions.sql (the two vote functions, nothing else).
-- Only while the web app that calls these functions (#111) is NOT live; once it is live, revert #111 first.
-- Stage A changes no table, policy or row, so dropping the functions (their grants go with them) undoes it completely.
-- Signatures checked against the migration: vote_page(text, uuid) and cast_vote(text, uuid, uuid).
--
-- Run:  supabase db query --linked -f scripts/vote-functions/rollback.sql
-- Then: supabase migration repair --linked --status reverted 20261207000001
-- Check: scripts/vote-functions/postcheck.sql returns no rows.
BEGIN;
DROP FUNCTION IF EXISTS public.cast_vote(text, uuid, uuid);
DROP FUNCTION IF EXISTS public.vote_page(text, uuid);
COMMIT;
