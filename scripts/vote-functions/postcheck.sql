-- Read-only check after Stage A (20261207000001_vote_functions.sql).
-- Run: supabase db query --linked -f scripts/vote-functions/postcheck.sql
--
-- Expect 2 rows, cast_vote and vote_page (reset_vote appears only after Stage D), each with:
--   prosecdef = true, proconfig = {search_path=""}, owner = postgres, anon_exec = true, auth_exec = true;
--   probe = null for vote_page (no vote has this token). cast_vote is never called here.
-- After the rollback it returns no rows.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) AS owner,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       CASE WHEN p.proname = 'vote_page' THEN public.vote_page('preflight-no-such-token', NULL)::text END AS probe
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('vote_page', 'cast_vote', 'reset_vote')
ORDER BY 1;
