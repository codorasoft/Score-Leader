-- CENSUS: how many matches have a score that is not their goals, or a result that is not their score?
-- To be answered before the migration 20261205000001_score_from_events.sql is applied, and again later.
-- Who runs it, how, and what each line means: docs/superpowers/plans/2026-12-05-score-from-events.md
--
-- One SELECT and nothing else: it can only read, and the SQL Editor shows its one result. The answer
-- has numbers only: no names, no emails, no league names, no ids. Which matches they are:
-- census-ids.sql, only when a developer asks for it.
WITH m AS (
  SELECT m.id, m.session_id, m.match_number, m.status, m.is_draw, m.winner_team_id, m.team1_id, m.team2_id,
         m.team1_score AS score1, m.team2_score AS score2, to_char(s.date, 'YYYY-MM') AS month,
         (SELECT count(*) FROM public.match_events e WHERE e.match_id = m.id AND e.team_id = m.team1_id AND e.event_type IN ('goal', 'penalty_goal', 'own_goal')) AS goals1,
         (SELECT count(*) FROM public.match_events e WHERE e.match_id = m.id AND e.team_id = m.team2_id AND e.event_type IN ('goal', 'penalty_goal', 'own_goal')) AS goals2
  FROM public.matches m JOIN public.sessions s ON s.id = m.session_id
), score_differs AS (
  SELECT m.*, CASE
    WHEN goals1 + goals2 = 0 THEN 'no goal on the timeline at all'
    WHEN score1 >= goals1 AND score2 >= goals2 THEN 'score is higher: goals are missing on the timeline'
    WHEN score1 <= goals1 AND score2 <= goals2 THEN 'score is lower: goals were not counted'
    ELSE 'higher for one team, lower for the other' END AS kind
  FROM m WHERE (score1, score2) IS DISTINCT FROM (goals1, goals2)
), result_differs AS (
  SELECT m.*, CASE WHEN score1 = score2 THEN 'level, and not marked as a draw'
    ELSE 'one team has more goals, and the result says otherwise' END AS kind
  FROM m WHERE status = 'completed' AND CASE WHEN score1 = score2 THEN NOT is_draw
    ELSE is_draw OR winner_team_id IS DISTINCT FROM CASE WHEN score1 > score2 THEN team1_id ELSE team2_id END END
), strangers AS (
  SELECT e.event_type IN ('goal', 'penalty_goal', 'own_goal') AS is_goal
  FROM public.match_events e JOIN m ON m.id = e.match_id
  WHERE e.event_type <> 'swap' AND e.team_id NOT IN (m.team1_id, m.team2_id)
)
SELECT what, which, kind, n AS "how many" FROM (
  SELECT '1 matches in all' AS what, status::text AS which, '' AS kind, count(*) AS n FROM m GROUP BY status
  UNION ALL SELECT '2 score is not the goals on the timeline', 'total', '', count(*) FROM score_differs
  UNION ALL SELECT '2 score is not the goals on the timeline', status || ', ' || month, kind, count(*) FROM score_differs GROUP BY status, month, kind
  UNION ALL SELECT '3 ended, but the result does not fit the score', 'total', '', count(*) FROM result_differs
  UNION ALL SELECT '3 ended, but the result does not fit the score', status || ', ' || month, kind, count(*) FROM result_differs GROUP BY status, month, kind
  UNION ALL SELECT '4 bookings with a match number used more than once', 'total', '', count(DISTINCT session_id)
    FROM (SELECT session_id FROM m GROUP BY session_id, match_number HAVING count(*) > 1) d
  UNION ALL SELECT '5 goals for a team that is not playing the match', 'total', '', count(*) FROM strangers WHERE is_goal
  UNION ALL SELECT '6 other entries for a team that is not playing the match', 'total', '', count(*) FROM strangers WHERE NOT is_goal
) answer
ORDER BY what, which <> 'total', which, kind;
