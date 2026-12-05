-- PROTOTYPE, NOT DEPLOYED. Takes step 1 back; the scores stay as they are.
DROP TRIGGER a_lock_match ON public.match_events;
DROP TRIGGER match_events_set_score ON public.match_events;
DROP TRIGGER matches_keep_itself ON public.matches;
DROP FUNCTION public.lock_match_of_event(), public.score_follows_events(), public.match_keeps_itself(), public.score_of(uuid, uuid);
ALTER TABLE public.matches DROP COLUMN state_version;
