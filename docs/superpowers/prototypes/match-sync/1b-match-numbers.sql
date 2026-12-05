-- PROTOTYPE, NOT DEPLOYED. Step 1b: a match number exists once in a session. Undone by 1b-rollback.sql.
-- Fails, and changes nothing, while a session has a number twice. This finds them:
--   SELECT session_id, match_number, count(*) FROM public.matches GROUP BY 1, 2 HAVING count(*) > 1;
CREATE UNIQUE INDEX matches_session_number_idx ON public.matches (session_id, match_number);
