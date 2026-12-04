-- PROTOTYPE, NOT DEPLOYED. Takes steps 2 and 3 back. Matches, events and teams are ordinary rows and stay.
DROP TRIGGER a_guard_direct_writes ON public.matches;
DROP TRIGGER a_guard_direct_writes ON public.match_events;
DROP TRIGGER a_guard_direct_writes ON public.team_players;
DROP FUNCTION public.apply_match_commands(jsonb), public.acquire_match_lease(uuid, uuid, text, boolean), public.release_match_lease(uuid, uuid);
DROP SCHEMA match_sync CASCADE;
DROP TABLE public.match_commands, public.match_leases, public.league_members, public.match_sync_leagues;
DROP FUNCTION public.can_record_match(uuid);
ALTER TABLE public.matches DROP COLUMN recorded_by;
