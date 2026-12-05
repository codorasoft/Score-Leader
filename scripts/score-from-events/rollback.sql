-- Takes supabase/migrations/20261205000001_score_from_events.sql back. NOT a migration, and outside
-- supabase/migrations so that `supabase db push` can't apply it. How and when: the plan
-- docs/superpowers/plans/2026-12-05-score-from-events.md.
-- The scores stay as they are. Everything or nothing: run twice, the second run changes nothing.
BEGIN;
-- In the order in which a goal takes them, and for less than a second, as in the migration. "lock
-- timeout" means that somebody was writing and nothing has changed: run it again.
SET LOCAL lock_timeout = '800ms';
LOCK TABLE public.match_events, public.matches IN SHARE ROW EXCLUSIVE MODE;

DROP TRIGGER match_events_lock_match ON public.match_events;
DROP TRIGGER match_events_take_turns ON public.match_events;
DROP TRIGGER match_events_score_insert ON public.match_events;
DROP TRIGGER match_events_score_delete ON public.match_events;
DROP TRIGGER match_events_score_update ON public.match_events;
DROP TRIGGER matches_take_turns ON public.matches;
DROP TRIGGER matches_score_is_counted ON public.matches;
DROP TRIGGER matches_stay_finished ON public.matches;
DROP FUNCTION public.lock_match_of_goal(), public.take_turns_deleting(), public.score_follows_goals(),
  public.count_score(uuid, uuid[]), public.score_is_counted(), public.finished_match_stays_finished(),
  public.is_goal(public.event_type);
COMMIT;
