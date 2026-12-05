-- Takes supabase/migrations/20261205000001_score_from_events.sql back. NOT a migration, and outside
-- supabase/migrations so that `supabase db push` can't apply it. How and when: the plan
-- docs/superpowers/plans/2026-12-05-score-from-events.md.
-- The scores stay as they are. Everything or nothing; run a second time, it changes nothing.
BEGIN;
-- Dropping a trigger locks its table against everything, reading included, until the end. In the order
-- in which a goal takes the tables, and for less than a second: "lock timeout" means that somebody was
-- reading or writing and nothing has changed. Run it again.
SET LOCAL lock_timeout = '800ms';
LOCK TABLE public.match_events, public.matches IN ACCESS EXCLUSIVE MODE;

DROP TRIGGER IF EXISTS match_events_take_turns ON public.match_events;
DROP TRIGGER IF EXISTS match_events_score_insert ON public.match_events;
DROP TRIGGER IF EXISTS match_events_score_delete ON public.match_events;
DROP TRIGGER IF EXISTS match_events_score_update ON public.match_events;
DROP TRIGGER IF EXISTS matches_take_turns ON public.matches;
DROP TRIGGER IF EXISTS matches_score_is_counted ON public.matches;
DROP TRIGGER IF EXISTS matches_stay_finished ON public.matches;
DROP FUNCTION IF EXISTS public.take_turns_deleting(), public.score_follows_goals(), public.score_is_counted(),
  public.finished_match_stays_finished(), public.is_goal(public.event_type);
COMMIT;
