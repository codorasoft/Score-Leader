// Would the tests notice a mistake? Takes one safeguard at a time out of the migration and runs the tests
// that are there for it. Every line must say "noticed".   node scripts/score-from-events/mutate.mjs
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const good = readFileSync(join(root, 'supabase/migrations/20261205000001_score_from_events.sql'), 'utf8').replaceAll('\r\n', '\n')
const file = join(root, '.superpowers', 'mutated.sql')

const TRUSTED = /current_user (NOT )?IN \('postgres', 'supabase_admin', 'service_role'\)/g
const REVOKED = 'public.finished_match_stays_finished() FROM PUBLIC, anon, authenticated, service_role;'
// What is changed, the tests that must fail, the text, and what it becomes
const MUTATIONS = [
  ['no time limit for the table locks', 'I2,I4', "  SET LOCAL lock_timeout = '800ms';\n", ''],
  ['no check that it runs as one transaction', 'I5', /\n-- Everything below relies on those locks[\s\S]*?END \$\$;\n/, '\n'],
  ['the match is not locked before its goals are counted', 'S2,R1', 'PERFORM 1 FROM public.matches WHERE id = ANY (v_matches) ORDER BY id FOR NO KEY UPDATE;', ''],
  ['no turns between undo and deletion', 'D1', /  IF auth\.uid\(\) IS NOT NULL THEN[\s\S]*?END IF;\n/, ''],
  ['turns only for undos, not for moved goals', 'D1', 'match_events_take_turns BEFORE DELETE OR UPDATE OF match_id, team_id, event_type', 'match_events_take_turns BEFORE DELETE'],
  ['one turn for all leagues', 'D3', `'score_from_events ' || auth.uid()`, `'score_from_events one'`],
  ['server work takes one turn for everybody', 'D4', /  IF auth\.uid\(\) IS NOT NULL THEN\n(.*)\n  END IF;\n/, `  IF auth.uid() IS NOT NULL THEN\n    PERFORM pg_advisory_xact_lock_shared(hashtextextended('score_from_events', 0));\n$1\n  ELSE\n    PERFORM pg_advisory_xact_lock(hashtextextended('score_from_events', 0));\n  END IF;\n`],
  ['every event counts the match, not only a goal', 'L3', 'INTO v_matches FROM came WHERE public.is_goal(event_type);', 'INTO v_matches FROM came;'],
  ['a moved goal is counted only where it was', 'S4', /\n {6}UNION ALL\n.*\n.*\n/, '\n'],
  ['own goals are forgotten', 'S1,S4', `('goal', 'penalty_goal', 'own_goal')`, `('goal', 'penalty_goal')`],
  ['the count runs with the caller\'s rights', 'F3', 'SECURITY DEFINER\nSET', 'SECURITY INVOKER\nSET'],
  ['the score an app sends is taken', 'S1,L3', `IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN RETURN NEW; END IF;`, 'RETURN NEW;'],
  ['only one of the two score columns is watched', 'L3', 'BEFORE UPDATE OF team1_score, team2_score, status', 'BEFORE UPDATE OF team1_score, status'],
  ['ending a match doesn\'t count it', 'L5', 'BEFORE UPDATE OF team1_score, team2_score, status', 'BEFORE UPDATE OF team1_score, team2_score'],
  ['a finished match takes the score an app sends', 'L1', `IF OLD.status <> 'completed' THEN\n    SELECT`, 'IF true THEN\n    SELECT'],
  ['a finished match takes a result worked out from another score', 'F3', /\n {4}NEW\.is_draw := .*\n.*\n.*\n/, '\n'],
  ['a finished match can be started again', 'F2', `RAISE EXCEPTION 'This match is over. Its clock can no longer change.';`, 'NULL;'],
  ['only the status of a finished match is watched, not its clock', 'F2', 'BEFORE UPDATE OF status, period, period_seconds, timer_status, timer_started_at, timer_elapsed_seconds ON', 'BEFORE UPDATE OF status ON'],
  ['finished matches are closed to the server\'s own work too', 'F4', `IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN\n    RAISE`, 'IF true THEN\n    RAISE'],
  ['the rules hold only for the two API roles named, any other role goes through', 'X2', TRUSTED,
    (_m, not) => `current_user ${not ? '' : 'NOT '}IN ('anon', 'authenticated')`],
  ['the functions can be called from outside', 'I1', /REVOKE ALL ON FUNCTION[\s\S]*$/, ''],
  // Last, and removed again afterwards: the rollback doesn't know it
  ['a function an app can call writes matches with its owner\'s rights', 'X2,Q1', REVOKED, `${REVOKED}
CREATE FUNCTION public.mutant_reset(p uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $f$ UPDATE public.matches SET team1_score = 0 WHERE id = p $f$;
GRANT EXECUTE ON FUNCTION public.mutant_reset(uuid) TO authenticated;`],
]

const run = (sql, only) => {
  writeFileSync(file, sql)
  const { stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, 'check.mjs')], { env: { ...process.env, MIGRATION: file, ONLY: only, SECONDS: process.env.SECONDS ?? '10' }, encoding: 'utf8' })
  spawnSync('docker', ['exec', 'supabase_db_sl-score-it', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', 'DROP FUNCTION IF EXISTS public.mutant_reset(uuid)'])
  const lines = stdout.split('\n')
  return { passed: lines.filter((l) => l.startsWith('ok ')).length, failed: lines.flatMap((l, i) => (l.startsWith('FAIL') ? [`${l.split(' ')[1]}: ${lines.slice(i + 1, i + 12).map((x) => x.trim()).filter(Boolean).join(' ').slice(0, 150)}`] : [])), stderr }
}
// The same tests on the migration as it is
const all = [...new Set(MUTATIONS.flatMap(([, tests]) => tests.split(',')))].join(',')
const control = run(good, all)
if (control.failed.length || !control.passed) { console.log('The migration itself fails:', control.failed, control.stderr); process.exit(1) }
console.log(`nothing changed: ${control.passed} tests pass (${all})\n`)

let missed = 0
for (const [what, tests, from, to] of MUTATIONS) {
  const bad = good.replace(from, to)
  if (bad === good) throw new Error(`nothing to change for "${what}"`)
  const { failed } = run(bad, tests)
  // Every test named has to notice it, not just one of them
  const noticed = tests.split(',').every((t) => failed.some((f) => f.startsWith(`${t}:`)))
  if (!noticed) missed++
  console.log(`${noticed ? 'noticed' : 'MISSED '} ${what} (${tests})\n${failed.map((f) => `          ${f}`).join('\n')}`)
}
console.log(`\n${MUTATIONS.length - missed} of ${MUTATIONS.length} noticed`)
process.exit(missed ? 1 : 0)
