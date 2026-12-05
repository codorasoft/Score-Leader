// Would the tests notice a mistake? Takes one safeguard at a time out of the migration and runs the tests
// that are there for it. Every line must say "noticed".   node scripts/score-from-events/mutate.mjs
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const good = readFileSync(join(root, 'supabase/migrations/20261205000001_score_from_events.sql'), 'utf8').replaceAll('\r\n', '\n')
const file = join(root, '.superpowers', 'mutated.sql')

const LOCK = 'PERFORM 1 FROM public.matches WHERE id IN (OLD.match_id, NEW.match_id) FOR NO KEY UPDATE;'
const GAP = /\n {4}AND \(m\.status <> 'completed'\n.*\n.*\)\)\n/
// What is changed, the tests that must fail, the text, and what it becomes
const MUTATIONS = [
  ['no lock before a goal', 'S2,R1', LOCK, 'NULL;'],
  ['a goal that changes team doesn\'t lock', 'S2', 'match_events_lock_match BEFORE INSERT OR DELETE OR UPDATE OF match_id, team_id, event_type', 'match_events_lock_match BEFORE INSERT OR DELETE OR UPDATE OF match_id'],
  ['the lock works for anybody, not only the owner', 'X1', /(lock_match_of_goal\(\)\nRETURNS trigger\nLANGUAGE plpgsql\nSECURITY) INVOKER/, '$1 DEFINER'],
  ['no turns between undo and deletion', 'D1', /IF auth\.uid\(\) IS NOT NULL THEN[\s\S]*?END IF;\n/, ''],
  ['turns only for undos, not for moved goals', 'D1', 'match_events_take_turns BEFORE DELETE OR UPDATE OF match_id, team_id, event_type', 'match_events_take_turns BEFORE DELETE'],
  ['one turn for all leagues', 'D3', `'score_from_events ' || auth.uid()`, `'score_from_events one'`],
  ['visitors take turns too', 'X1', `ELSIF current_user <> 'anon' THEN`, 'ELSE'],
  ['every event counts the match, not only a goal', 'L3', 'FROM came WHERE public.is_goal(event_type) GROUP BY match_id', 'FROM came GROUP BY match_id'],
  ['a moved goal is counted only where it was', 'S4', /\n {6}UNION ALL\n.*\n.*\n/, '\n'],
  ['own goals are forgotten', 'S1,S4', `('goal', 'penalty_goal', 'own_goal')`, `('goal', 'penalty_goal')`],
  ['finished matches always get the count', 'L1,L4', GAP, '\n'],
  ['finished matches forget what was just taken away', 'F3,S4', / \+ cardinality\(array_positions\(p_gone, m\.team[12]_id\)\)/g, ''],
  ['the count runs with the caller\'s rights', 'F3', 'SECURITY DEFINER\nSET', 'SECURITY INVOKER\nSET'],
  ['the score an app sends is taken', 'S1,S3', `IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;`, 'RETURN NEW;'],
  ['only one of the two score columns is watched', 'L3', 'BEFORE UPDATE OF team1_score, team2_score', 'BEFORE UPDATE OF team1_score'],
  ['a finished match takes the score an app sends', 'L1', `IF OLD.status <> 'completed' THEN\n    SELECT`, 'IF true THEN\n    SELECT'],
  ['a finished match takes a result worked out from another score', 'L1,F3', /\n {4}NEW\.is_draw := .*\n.*\n.*\n/, '\n'],
  ['a finished match can be started again', 'F2', `RAISE EXCEPTION 'This match is over. Its clock can no longer change.';`, 'NULL;'],
  ['only the status of a finished match is watched, not its clock', 'F2', 'BEFORE UPDATE OF status, period, period_seconds, timer_status, timer_started_at, timer_elapsed_seconds ON', 'BEFORE UPDATE OF status ON'],
  ['finished matches are closed to the server\'s own work too', 'F4', /(finished_match_stays_finished\(\)[\s\S]*?)IF current_user IN \('anon', 'authenticated'\) THEN/, '$1IF true THEN'],
  ['the functions can be called from outside', 'I1', /REVOKE ALL ON FUNCTION[\s\S]*$/, ''],
]

const run = (sql, only) => {
  writeFileSync(file, sql)
  const { stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, 'check.mjs')], { env: { ...process.env, MIGRATION: file, ONLY: only, SECONDS: process.env.SECONDS ?? '10' }, encoding: 'utf8' })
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
