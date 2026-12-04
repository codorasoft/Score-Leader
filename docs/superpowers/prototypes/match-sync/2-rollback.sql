-- PROTOTYPE, NOT DEPLOYED. Takes step 2 back. No data is lost: the functions only wrote ordinary rows.
DROP TRIGGER match_events_refuse_late ON public.match_events;
DROP TRIGGER matches_result_fits_score ON public.matches;
DROP FUNCTION public.refuse_late_events(), public.result_fits_score(), public.end_match(uuid, int, int, jsonb), public.set_match_clock(uuid, jsonb, jsonb),
  public.undo_match_event(uuid, uuid), public.swap_players(uuid, uuid, uuid, uuid, uuid, uuid, int, int, timestamptz);
