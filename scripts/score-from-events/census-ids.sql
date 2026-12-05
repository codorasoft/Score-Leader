-- CENSUS, the matches by id: only when a developer asks for it, after census.sql. One SELECT that only
-- reads, like census.sql. It shows ids of bookings, but no names.
SELECT s.date, m.session_id, m.match_number, m.status, m.team1_score, m.team2_score, g.goals1, g.goals2, m.is_draw,
       CASE m.winner_team_id WHEN m.team1_id THEN 'team 1' WHEN m.team2_id THEN 'team 2' END AS winner
FROM public.matches m JOIN public.sessions s ON s.id = m.session_id
CROSS JOIN LATERAL (
  SELECT count(*) FILTER (WHERE e.team_id = m.team1_id) AS goals1, count(*) FILTER (WHERE e.team_id = m.team2_id) AS goals2
  FROM public.match_events e WHERE e.match_id = m.id AND e.event_type IN ('goal', 'penalty_goal', 'own_goal')) g
WHERE (m.team1_score, m.team2_score) IS DISTINCT FROM (g.goals1, g.goals2)
   OR (m.status = 'completed' AND CASE WHEN m.team1_score = m.team2_score THEN NOT m.is_draw
       ELSE m.is_draw OR m.winner_team_id IS DISTINCT FROM CASE WHEN m.team1_score > m.team2_score THEN m.team1_id ELSE m.team2_id END END)
   OR (m.session_id, m.match_number) IN (SELECT session_id, match_number FROM public.matches GROUP BY 1, 2 HAVING count(*) > 1)
ORDER BY s.date, m.session_id, m.match_number;
