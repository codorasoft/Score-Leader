// Tests supabase/migrations/20261205000001_score_from_events.sql with several real connections at once,
// real logins, the real security rules and the app's own outbox. Not part of `npm test`, which needs no
// server. It installs the migration on the throwaway stack of stack.mjs and takes it out again:
//   node scripts/score-from-events/stack.mjs up
//   node scripts/score-from-events/check.mjs
//   APP_SRC=<folder>   the phones run another version of src/ (keep it outside the repo, or `npm test` runs its tests)
//   ONLY=S1,L1         some tests only
//   SECONDS=120        length of the mixed run R1 (30 by default)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  Session, admin, connection, deadlocks, eventsOf, finish, history, id, inOrder, install, isInstalled, matchRow, migrationText, newAccount, newLeague,
  newMatch, ok, outboxVersion, phone, pick, psqlFile, push, pushFolder, range, root, schemaDump, score, seedGoals, sessionPage, sleep, sql, sqlText,
  takeBack, test, visitor, waiting,
} from './lib.mjs'

const GOALS = ['goal', 'penalty_goal', 'own_goal']
// Counted in the database: the API gives at most 1000 rows, and a match of the long run R1 can have more
async function scoreIsRight(matchId) {
  const m = await matchRow(matchId)
  const goals = await sql(`SELECT count(*) FILTER (WHERE team_id = '${m.team1_id}') || '-' || count(*) FILTER (WHERE team_id = '${m.team2_id}')
    FROM public.match_events WHERE match_id = '${matchId}' AND event_type IN ('goal', 'penalty_goal', 'own_goal')`)
  assert.equal(`${m.team1_score}-${m.team2_score}`, goals, 'the score is the goals on the timeline')
  return m
}
const resultFits = (m) => (m.team1_score === m.team2_score ? m.is_draw : !m.is_draw && m.winner_team_id === (m.team1_score > m.team2_score ? m.team1_id : m.team2_id))
const result = (m, l) => `${m.team1_score}-${m.team2_score}, winner ${['green', 'blue', 'yellow'][l.teams.indexOf(m.winner_team_id)] ?? 'none'}${m.is_draw ? ' (draw)' : ''}`
const goalRow = (l, matchId, i = 0, more = {}) => ({ id: id(), match_id: matchId, player_id: l.players[i % 4], team_id: l.teams[Math.floor((i % 4) / 2)], event_type: 'goal', period: 1, elapsed_seconds: i, ...more })
const doneMatch = (l, score1, score2, more = {}) => newMatch(l, {
  status: 'completed', team1_score: score1, team2_score: score2, is_draw: score1 === score2, winner_team_id: l.teams[score1 >= score2 ? 0 : 1], timer_elapsed_seconds: 420, period_seconds: [420], ...more })
const sent = (query) => Promise.resolve(query)

// Two phones of the same coach with the match open at 0-0, its clock running
async function twoPhones() {
  const l = await newLeague()
  const [a, b] = [phone(l), phone(l)]
  await a.look(); await a.start(); await a.look(); await b.look()
  return { l, a, b, green: l.teams[0], blue: l.teams[1], yellow: l.teams[2], p: l.players }
}
const nothingRefused = (...phones) => assert.deepEqual(phones.flatMap((x) => [x.refused(), x.pending(), x.sent.filter((s) => s.status >= 400).length]), phones.flatMap(() => [0, 0, 0]))

// ===== Both with and without the migration, to compare

// A goal for blue while the match is being ended as a win for green, in both orders
async function goalAgainstEnd() {
  const seen = {}
  for (const order of ['goal first', 'end first']) {
    const { l, a, b, green, blue, p } = await twoPhones()
    await a.goal(p[0], green); await a.look(); await b.look()
    const both = [() => b.goal(p[2], blue), () => a.finish(green)]
    await inOrder(l.match, order === 'goal first' ? both : both.reverse())
    const m = await matchRow(l.match)
    assert.equal(m.status, 'completed')
    seen[order] = result(m, l)
  }
  return seen
}

// What each kind of account gets when it tries to write another league's match: status, code, rows
async function strangers() {
  const l = await newLeague()
  const [goal] = await seedGoals(l, l.match, [l.teams[0]])
  const done = await doneMatch(l, 0, 0, { match_number: 2 })
  const other = await newLeague()
  const superadmin = await newAccount('super', { role: 'superadmin', max_leagues: 0, features: [] })
  const all = async () => JSON.stringify([await matchRow(l.match), await matchRow(done), await eventsOf(l.match)])
  const before = await all()
  const tries = async (db) => {
    const answers = []
    for (const query of [
      db.from('match_events').insert(goalRow(l, l.match)),
      db.from('match_events').insert(goalRow(l, l.match, 0, { event_type: 'assist' })),
      db.from('match_events').update({ team_id: l.teams[1] }, { count: 'exact' }).eq('id', goal.id),
      db.from('match_events').delete({ count: 'exact' }).eq('id', goal.id),
      db.from('matches').update({ team1_score: 9 }, { count: 'exact' }).eq('id', l.match),
      db.from('matches').update({ status: 'active' }, { count: 'exact' }).eq('id', done),
      db.from('matches').delete({ count: 'exact' }).eq('id', l.match),
      db.rpc('finish_match', { p_match_id: l.match, p_is_draw: false, p_winner_team_id: l.teams[0], p_draw_resolved_by: null, p_penalties_team1: null, p_penalties_team2: null, p_elapsed_seconds: 1, p_period_seconds: [1], p_next_team1: l.teams[0], p_next_team2: l.teams[2], p_next_queue: [l.teams[1]] }),
      db.from('matches').select('team1_score').eq('id', l.match),
      db.from('match_events').select('event_type').eq('match_id', l.match),
    ]) { const a = await query; answers.push([a.status, a.error?.code ?? null, a.count ?? a.data?.length ?? null].join(' ')) }
    return answers
  }
  const seen = { visitor: await tries(visitor()), 'another owner': await tries(other.owner.db), superadmin: await tries(superadmin.db) }
  await ok(admin.from('admin_profiles').update({ is_disabled: true }).eq('user_id', l.owner.user))
  seen['disabled owner'] = await tries(l.owner.db)
  assert.equal(await all(), before)
  return seen
}

// An old finished 5-3, typed in without its goals: the session page adds one goal for blue
async function typedScoreCorrected() {
  const l = await newLeague()
  const m = await doneMatch(l, 5, 3, { match_number: 2 })
  await sessionPage(l).addGoal(m, l.teams[1], l.players[2])
  return result(await matchRow(m), l)
}

// What a visitor's live page hears of each action (the subscriptions of LiveSessionPage)
async function messages() {
  const { l, a, green, p } = await twoPhones()
  let heard = 0
  const page = visitor()
  const on = (table, filter) => ({ event: '*', schema: 'public', table, filter })
  await new Promise((done) => {
    page.channel('live', { config: { postgres_changes_options: { wait: true } } })
      .on('postgres_changes', on('matches', `session_id=eq.${l.session}`), () => { heard++ })
      .on('postgres_changes', on('match_events', `match_id=eq.${l.match}`), () => { heard++ })
      .subscribe((status) => { if (status === 'SUBSCRIBED') done() })
  })
  // The changes of a long run before this one can still be in the queue of the live server: up to 15 minutes
  for (let i = 0; i < 1200 && !heard; i++) {
    await ok(admin.from('matches').update({ queue: [] }).eq('id', l.match)); await sleep(700) }
  assert.ok(heard, 'the page hears something')
  await sleep(1500)
  const seen = {}
  const count = async (name, action) => { heard = 0; await action(); await sleep(2000); seen[name] = heard }
  await count('goal', () => a.goal(p[0], green))
  await count('goal with assist', () => a.goal(p[0], green, 60, p[1]))
  await count('card', () => a.card(p[0], green))
  await count('undo of the card', () => a.undo(a.screen.events.at(-1)))
  await count('undo of a goal', async () => a.undo((await eventsOf(l.match)).find((e) => e.event_type === 'goal')))
  await count('pause', () => a.pause(60))
  await page.removeAllChannels()
  return seen
}

console.log(`The phones run ${outboxVersion}\n`)
if (await isInstalled()) await takeBack()

const today = {}
await test('A0 without the migration: what it is for, seen on this database', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green); await b.goal(p[1], green)
  assert.equal(await score(l.match), '1-0')
  await a.finish(green)
  await b.start()
  assert.equal((await matchRow(l.match)).status, 'active')
  Object.assign(today, { end: await goalAgainstEnd(), strangers: await strangers(), typed: await typedScoreCorrected() })
  return 'two goals of two phones count as one, and a late "start" opens a finished match again'
})
if (!process.env.ONLY || process.env.ONLY.split(',').includes('T1')) today.messages = await messages()

// Old matches as the live database can have them
const old = await newLeague()
const typed = await doneMatch(old, 5, 3, { match_number: 10 }) // a score typed in without its goals
const partly = await doneMatch(old, 2, 4, { match_number: 11 })
await seedGoals(old, partly, [old.teams[0]])
const tooLow = await doneMatch(old, 1, 0, { match_number: 12 }) // a goal of a second phone that was never counted
await seedGoals(old, tooLow, [old.teams[0], old.teams[0]])
const oldScoresStay = async () => { for (const [m, s] of [[typed, '5-3'], [partly, '2-4'], [tooLow, '1-0']]) assert.equal(await score(m), s) }

const TABLES = ['leagues', 'players', 'sessions', 'session_players', 'teams', 'team_players', 'matches', 'match_events']
// ctid and xmin show a row that was written again, even with the same values
const content = () => sql(TABLES.map((t) => `SELECT '${t}', count(*), md5(coalesce(string_agg(x.ctid::text || x.xmin::text || to_jsonb(x)::text, '' ORDER BY to_jsonb(x)::text), '')) FROM public.${t} x`).join(' UNION ALL ') + ' ORDER BY 1')
const contentBefore = await content()
const schemaBefore = schemaDump()

await install()

await test('I1 installing changes no row, and no rule, right or function that was there', async () => {
  assert.equal(await content(), contentBefore)
  const after = new Set(schemaDump().split('\n'))
  assert.deepEqual(schemaBefore.split('\n').filter((line) => !after.has(line)), [])
  const rights = await sql(`SELECT proname, prosecdef, has_function_privilege('anon', oid, 'EXECUTE'), has_function_privilege('authenticated', oid, 'EXECUTE'),
    has_function_privilege('service_role', oid, 'EXECUTE') FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    AND proname IN ('is_goal', 'count_score', 'score_follows_goals', 'lock_match_of_goal', 'take_turns_deleting', 'score_is_counted', 'finished_match_stays_finished') ORDER BY 1`)
  assert.equal(rights, ['finished_match_stays_finished|f|f|f|f', 'is_goal|f|t|t|t', 'score_follows_goals|t|f|f|f', 'score_is_counted|f|f|f|f', 'take_turns_deleting|f|f|f|f'].join('\n'))
})
// A write in progress on a match while `during` runs, given up after 5 s at the latest
async function writing(during) {
  const busy = new Session()
  await busy.run(`BEGIN; UPDATE public.matches SET queue = queue WHERE id = '${typed}'`)
  const timer = setTimeout(() => busy.psql.stdin.write('ROLLBACK;\n'), 5000)
  try { return await during() } finally { clearTimeout(timer); await busy.run('ROLLBACK'); busy.close() }
}
await test('I2 installing stops with nothing changed while a write is in progress, and a second time', async () => {
  await takeBack()
  const start = Date.now()
  await writing(() => assert.rejects(install, /lock timeout/))
  const waited = Date.now() - start
  assert.equal(await isInstalled(), false)
  assert.equal(schemaDump(), schemaBefore)
  const free = Date.now()
  await install()
  const took = Date.now() - free
  const installed = schemaDump()
  await assert.rejects(install, /already exists/)
  assert.equal(schemaDump(), installed)
  return `gave up after ${waited} ms; otherwise it takes ${took} ms`
})
await test('I4 supabase db push itself: one transaction, so it gives up with nothing changed while a write is in progress, and applies everything when free', async () => {
  const viaPsql = schemaDump()
  await takeBack()
  await sql(`DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261205000001'`)
  const folder = pushFolder()
  const start = Date.now()
  const busy = await writing(() => push(folder))
  const waited = Date.now() - start
  assert.notEqual(busy.status, 0, busy.output)
  assert.match(busy.output, /lock timeout/)
  assert.deepEqual([await isInstalled(), await history()], [false, 0])
  assert.equal(schemaDump(), schemaBefore)
  let owners
  try {
    const free = await push(folder)
    assert.equal(free.status, 0, free.output)
    assert.equal(await history(), 1)
    assert.equal(schemaDump(), viaPsql, 'the same as installed with psql')
    owners = await sql(`SELECT DISTINCT proowner::regrole FROM pg_proc WHERE proname IN ('is_goal', 'score_follows_goals')`)
  } finally {
    await takeBack()
    await sql(`DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261205000001'`)
    await install()
  }
  return `${/ERROR: [^(]*lock timeout \(SQLSTATE \w+\)/.exec(busy.output)?.[0]}, after ${waited} ms; applied when free; functions owned by ${owners}`
})
await test('I5 run statement by statement instead of as one transaction, it stops before it changes anything', async () => {
  await takeBack()
  const answer = psqlFile(migrationText())
  assert.notEqual(answer.status, 0)
  assert.match(answer.output, /one transaction/)
  assert.equal(await isInstalled(), false)
  assert.equal(schemaDump(), schemaBefore)
  await install()
  return /ERROR.*/.exec(answer.output)?.[0]
})
await test('I3 phones go on recording while it is installed, taken back and installed again', async () => {
  const before = await deadlocks()
  const t = await twoPhones()
  let going = true
  const recording = Promise.all([[t.a, 0], [t.b, 2]].map(async ([app, player]) => {
    while (going) {
      await app.goal(t.p[player], t.l.teams[player / 2])
      if (Math.random() < 0.4) await app.undo(app.screen.events.at(-1))
      if (Math.random() < 0.2) await app.pause(60)
    }
  }))
  const took = []
  let again = 0
  try {
    for (const change of range(10).flatMap(() => [takeBack, install])) {
      await sleep(150)
      const start = Date.now()
      // As the plan says: "lock timeout" means run it again
      for (let done = false; !done;) { try { await change(); done = true } catch (error) { if (!/lock timeout/.test(error.message)) throw error; again++ } }
      took.push(Date.now() - start)
    }
    await sleep(400)
  } finally { going = false; await recording }
  nothingRefused(t.a, t.b)
  assert.equal(await deadlocks(), before)
  const m = await scoreIsRight(t.l.match)
  return `${t.a.sent.length + t.b.sent.length} requests, none refused, ${m.team1_score}-${m.team2_score}; 20 changes of the database, the longest ${Math.max(...took)} ms, ${again} run again after a lock timeout`
})
await test('Q1 the database rules tests of the repo (supabase/tests/tenancy.test.sql), in one transaction with the migration, as rehearse.sh runs them', async () => {
  await takeBack()
  const answer = await sqlText(`BEGIN; ${migrationText()}; ${readFileSync(join(root, 'supabase/tests/tenancy.test.sql'), 'utf8')};
    SELECT 'held ' || round(extract(epoch FROM clock_timestamp() - now()) * 1000) || ' ms'; ROLLBACK`)
  await install()
  assert.match(answer, /TENANCY TESTS PASSED/, /ERROR.*/.exec(answer)?.[0])
  return `the two tables were held for ${/held (\d+) ms/.exec(answer)?.[1]} ms`
})

await test('T1 what a visitor\'s live page hears', async () => {
  const seen = await messages()
  return Object.keys(seen).map((k) => `${k}: ${today.messages[k]} before, ${seen[k]} now`).join('\n')
})

// ===== Goals from phones that don't know of each other

await test('S1 two phones: every goal counts at once, also when only half of an action got through; nothing is refused', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  await a.goal(p[0], green)
  await b.goal(p[1], green, 60, p[0]) // its screen says 0-0, so it sends 1 as the score
  assert.equal(await score(l.match), '2-0')
  await b.ownGoal(p[0], blue) // the player is green, the goal is blue's
  assert.equal(await score(l.match), '2-1')
  await a.look()
  a.net.cutAfter = a.sent.length + 1
  await a.goal(p[0], green)
  assert.equal(await score(l.match), '3-1') // its score change still waits on the phone
  a.net.cutAfter = 0; a.net.online = true
  assert.equal(await a.outbox.flush(), true)
  await b.look()
  await b.undo((await eventsOf(l.match)).find((e) => e.event_type === 'own_goal'))
  assert.equal(await score(l.match), '3-0')
  await b.card(p[2], blue); await b.swap(p[0], green, p[4], l.teams[2])
  // Without a signal for a while, with an old score, and everything sent later
  b.net.online = false
  await b.goal(p[2], blue); await b.goal(p[2], blue); await b.undo(b.screen.events.at(-1))
  await a.look(); await a.goal(p[1], green)
  b.net.online = true
  assert.equal(await b.outbox.flush(), true)
  assert.equal(await score(l.match), '4-1')
  await a.reload()
  await scoreIsRight(l.match)
  nothingRefused(a, b)
  // Every change of a match found its row. Only the two undos had no assist to remove.
  assert.equal([...a.sent, ...b.sent].filter((s) => s.count === 0).length, 2)
})
await test('S2 a second goal, an undo and a moved goal, each starting before another goal is saved', async () => {
  const seen = []
  for (const second of ['goal', 'goal of the same team', 'undo', 'moved to the other team']) {
    const { l, a, p, green, blue } = await twoPhones()
    await a.goal(p[1], green)
    const [there] = await eventsOf(l.match)
    const db = connection(l.owner).from('match_events')
    const one = new Session()
    await one.run(`BEGIN; INSERT INTO public.match_events (match_id, player_id, team_id, event_type) VALUES ('${l.match}', '${p[0]}', '${green}', 'goal')`)
    const answer = sent(second === 'undo' ? db.delete().eq('id', there.id) : second.startsWith('moved') ? db.update({ team_id: blue }).eq('id', there.id) : db.insert(goalRow(l, l.match, second === 'goal' ? 2 : 0)))
    await waiting(1)
    await one.run('COMMIT'); one.close()
    assert.equal((await answer).error, null)
    await scoreIsRight(l.match)
    seen.push(await score(l.match))
  }
  assert.deepEqual(seen, ['2-1', '3-0', '1-0', '1-1'])
})
await test('S3 a goal, the undo of another one and an absolute score, waiting for the match in all six orders', async () => {
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const { l, a, p, green } = await twoPhones()
    await a.goal(p[0], green)
    const [goal] = await eventsOf(l.match)
    const requests = [
      () => sent(connection(l.owner).from('match_events').insert(goalRow(l, l.match, 2))),
      () => sent(connection(l.owner).from('match_events').delete().eq('id', goal.id)),
      () => sent(connection(l.owner).from('matches').update({ team1_score: 7, team2_score: 7 }, { count: 'exact' }).eq('id', l.match)),
    ]
    const answers = await inOrder(l.match, order.map((i) => requests[i]))
    assert.deepEqual(answers.map((x) => x.error), [null, null, null])
    assert.equal(answers[order.indexOf(2)].count, 1)
    assert.equal(await score(l.match), '0-1')
    await scoreIsRight(l.match)
  }
})
await test('S4 an event that becomes a goal, stops being one, or moves to another team or match; several rows at once', async () => {
  const l = await newLeague()
  const db = connection(l.owner)
  const second = await newMatch(l, { match_number: 2 })
  const scores = async () => `${await score(l.match)} ${await score(second)}`
  const [one, two, guest] = [goalRow(l, l.match, 0, { event_type: 'penalty_goal' }), goalRow(l, l.match, 2), goalRow(l, l.match, 0, { player_id: l.players[5] })]
  await ok(db.from('match_events').insert([one, two, guest, goalRow(l, second, 2)]))
  assert.equal(await scores(), '2-1 0-1')
  const change = async (values, row = one) => { await ok(db.from('match_events').update(values).eq('id', row.id)); return scores() }
  assert.equal(await change({ team_id: l.teams[1] }), '1-2 0-1')
  assert.equal(await change({ match_id: second }), '1-1 0-2')
  assert.equal(await change({ match_id: l.match, team_id: l.teams[0] }), '2-1 0-1')
  assert.equal(await change({ event_type: 'interception' }), '1-1 0-1')
  assert.equal(await change({ event_type: 'own_goal' }), '2-1 0-1')
  // A goal of a team that isn't playing counts for nobody, as in the app (scoreFromGoals)
  assert.equal(await change({ team_id: l.teams[2] }), '1-1 0-1')
  // What isn't about the score doesn't write the match
  const row = () => sql(`SELECT xmin, ctid FROM public.matches WHERE id = '${l.match}'`)
  const before = await row()
  await change({ event_type: 'own_goal', minute: 3, elapsed_seconds: 200 }, two)
  await ok(db.from('match_events').insert(goalRow(l, l.match, 0, { event_type: 'red_card', suspension_minutes: 2 })))
  await ok(db.from('match_events').update({ suspension_ended_at: new Date().toISOString() }).eq('match_id', l.match))
  assert.equal(await row(), before)
  // The same goal sent again, the second time as an upsert that ignores it
  assert.equal((await db.from('match_events').insert(guest)).error.code, '23505')
  await ok(db.from('match_events').upsert(guest, { ignoreDuplicates: true }))
  assert.equal(await scores(), '1-1 0-1')
  await ok(db.from('match_events').delete().eq('match_id', l.match))
  assert.equal(await scores(), '0-0 0-1')
  // Several goals taken at once from a finished match whose score was right
  await ok(db.from('match_events').insert(range(4).map((i) => goalRow(l, l.match, i))))
  assert.equal(await scores(), '2-2 0-1')
  await ok(admin.from('matches').update({ status: 'completed', is_draw: true }).eq('id', l.match))
  await ok(db.from('match_events').delete().eq('match_id', l.match).eq('team_id', l.teams[0]))
  assert.equal(await scores(), '0-2 0-1')
})

// ===== The end of a match

await test('F1 a goal while the match is being ended, in both orders: the goal counts, and the winner is the one that was sent', async () => {
  const seen = await goalAgainstEnd()
  assert.equal(seen['goal first'], seen['end first'])
  assert.match(seen['goal first'], /^1-1/)
  return Object.keys(seen).map((order) => `${order}: ${seen[order]}${today.end ? ` (without the migration: ${today.end[order]})` : ''}`).join('\n')
})
await test('F2 a finished match is not started again and keeps its clock, whatever a phone sends late', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green)
  b.net.online = false
  await b.start(); await b.pause(5)
  await b.clock({ timer_status: 'stopped', timer_started_at: null, timer_elapsed_seconds: 9, period_seconds: [9] })
  await b.clock({ period: 2, timer_elapsed_seconds: 0, timer_started_at: new Date().toISOString(), timer_status: 'running', status: 'active', period_seconds: [9] })
  await b.clock({ period: 5, timer_status: 'stopped', timer_started_at: null })
  assert.equal((await a.finish(green)).error, null)
  const over = await matchRow(l.match)
  b.net.online = true
  assert.equal(await b.outbox.flush(), false)
  assert.deepEqual(await matchRow(l.match), over)
  assert.deepEqual([b.refused(), b.pending(), b.sent.at(-1)], [5, 0, { status: 400, count: null, code: 'P0001' }])
  // A clock that says what is there already is not a change; ending twice keeps the first result
  await b.clock({ timer_status: 'stopped', timer_started_at: null, timer_elapsed_seconds: 420 })
  assert.equal(b.refused(), 5)
  const again = await b.finish(l.teams[1])
  assert.equal(again.data, (await a.finish(green)).data)
  assert.equal((await matchRow(l.match)).winner_team_id, green)
  // At the same moment, in both orders
  for (const startFirst of [true, false]) {
    const t = await twoPhones()
    const both = [() => t.b.start(), () => t.a.finish(t.green)]
    await inOrder(t.l.match, startFirst ? both : both.reverse())
    const m = await matchRow(t.l.match)
    assert.deepEqual([m.status, m.timer_status, m.timer_started_at, t.b.refused()], ['completed', 'stopped', null, startFirst ? 0 : 1])
  }
})
await test('F3 a finished match can still be corrected: goals, own goals, assists, winner; its result always fits its score', async () => {
  const { l, a, green, blue, p } = await twoPhones()
  await a.goal(p[0], green); await a.finish(green)
  const page = sessionPage(l)
  const is = async (text) => { const m = await scoreIsRight(l.match); assert.equal(result(m, l), text); assert.ok(resultFits(m)) }
  await page.addGoal(l.match, blue, p[2], p[3])
  await is('1-1, winner green (draw)')
  await page.setWinner(l.match, blue)
  await is('1-1, winner blue (draw)')
  const own = await page.addGoal(l.match, blue, p[0], null, 'own_goal')
  await is('1-2, winner blue')
  await page.addGoal(l.match, green, p[0]); await page.addGoal(l.match, green, p[1], p[0])
  await is('3-2, winner green')
  await page.removeGoal(l.match, own.id)
  await is('3-1, winner green')
  assert.equal((await matchRow(l.match)).timer_elapsed_seconds, 420)
  // Two pages at once: a result worked out from an older score doesn't replace the newer one
  await page.insertGoal(l.match, blue, p[2])
  const stale = await page.readResult(l.match) // 3-2 for green
  for (const _ of range(2)) await page.addGoal(l.match, blue, p[3])
  await page.saveResult(l.match, stale)
  await is('3-4, winner blue')
})
await test('F4 the server\'s own work on a finished match is not held up: repairs, migrations, the service login', async () => {
  const l = await newLeague()
  const done = await doneMatch(l, 1, 0)
  await sql(`UPDATE public.matches SET timer_elapsed_seconds = 419, status = 'active' WHERE id = '${done}'`)
  await ok(admin.from('matches').update({ status: 'completed' }).eq('id', done))
  await ok(admin.from('matches').update({ timer_elapsed_seconds: 418, team1_score: 2 }).eq('id', done))
  const m = await matchRow(done)
  assert.deepEqual([m.status, m.timer_elapsed_seconds, m.team1_score], ['completed', 418, 2])
})

await test('F5 six phones record goals and take them back while two others end the match again and again', async () => {
  const before = await deadlocks()
  const l = await newLeague()
  const errors = []
  let requests = 0
  const send = async (query) => { requests++; const { error, status } = await query; if (error) errors.push(`${status} ${error.code}`) }
  const end = Date.now() + 4000
  await Promise.all([
    ...range(6).map(async (n) => {
      const db = connection(l.owner)
      while (Date.now() < end) {
        const row = goalRow(l, l.match, n)
        await send(db.from('match_events').insert(row))
        if (n % 2) await send(db.from('match_events').delete().eq('id', row.id))
      }
    }),
    ...range(2).map(async () => { const a = phone(l); while (Date.now() < end) await send(a.finish(l.teams[0])) }),
  ])
  assert.deepEqual([...new Set(errors)], [])
  assert.equal(await deadlocks(), before)
  await scoreIsRight(l.match)
  return `${requests} requests for one match in 4 s`
})

// ===== Old matches whose score isn't their goals

const is = async (l, m, text) => { const row = await matchRow(m); assert.equal(result(row, l), text); assert.ok(resultFits(row)) }
await test('L1 an old score typed in without its goals: cards, other columns and a phone\'s old number leave it; a goal added on the session page counts the timeline, as today', async () => {
  const db = connection(old.owner)
  const page = sessionPage(old)
  // A card, its undo, a change of other columns in every event there is
  const card = goalRow(old, typed, 0, { event_type: 'yellow_card' })
  await ok(db.from('match_events').insert(card)); await ok(db.from('match_events').delete().eq('id', card.id))
  await sql('UPDATE public.match_events SET period = 1, minute = 4, team_id = team_id')
  await oldScoresStay()
  // A phone that was away sends an old score
  await ok(db.from('matches').update({ team1_score: 1 }).eq('id', typed))
  await is(old, typed, '5-3, winner green')
  // The session page adds a goal: the timeline counts, with the result the page works out from it
  await page.addGoal(typed, old.teams[1], old.players[2])
  const now = result(await matchRow(typed), old)
  if (today.typed) assert.equal(now, today.typed, 'the same as without the migration')
  await is(old, typed, '0-1, winner blue')
  await scoreIsRight(typed)
  await is(old, partly, '2-4, winner blue')
  return `${now}${today.typed ? ` (without the migration: ${today.typed})` : ''}`
})
await test('L5 a match whose score is not its goals is counted when it ends, also without another goal', async () => {
  const l = await newLeague()
  await seedGoals(l, l.match, [l.teams[0]])
  await ok(admin.from('matches').update({ team1_score: 3, team2_score: 2 }).eq('id', l.match))
  const a = phone(l)
  await a.look()
  assert.equal((await a.finish(l.teams[0])).error, null)
  await scoreIsRight(l.match)
  await is(l, l.match, '1-0, winner green')
})
await test('L6 an old finished 5-3 whose timeline has a wrong goal for green and lacks one for blue becomes 4-3 in either order', async () => {
  const seen = []
  for (const order of ['remove first', 'add first']) {
    const l = await newLeague()
    const [green, blue] = l.teams
    const m = await doneMatch(l, 5, 3, { match_number: 2 })
    const [wrong] = await seedGoals(l, m, [green, green, green, green, green, blue, blue])
    const page = sessionPage(l)
    const steps = [() => page.removeGoal(m, wrong.id), () => page.addGoal(m, blue, l.players[2])]
    for (const step of order === 'remove first' ? steps : steps.reverse()) await step()
    await scoreIsRight(m)
    seen.push(result(await matchRow(m), l))
  }
  assert.deepEqual(seen, ['4-3, winner green', '4-3, winner green'])
})
await test('L2 a finished match with more goals on the timeline than in its score is put right with the next correction', async () => {
  const page = sessionPage(old)
  await page.setWinner(tooLow, old.teams[0])
  assert.equal(await score(tooLow), '1-0')
  await page.addGoal(tooLow, old.teams[1], old.players[2])
  assert.equal(await score(tooLow), '2-1')
})
await test('L3 an old match that was never ended counts from its goals, as the match screen does today when it opens', async () => {
  const l = await newLeague()
  await ok(admin.from('matches').update({ team1_score: 3, team2_score: 2 }).eq('id', l.match))
  const a = phone(l)
  await a.look(); await a.card(l.players[0], l.teams[0])
  assert.equal(await score(l.match), '3-2')
  await a.goal(l.players[0], l.teams[0])
  assert.equal(await score(l.match), '1-0')
  // A goal saved just before the migration and its score just after it, even one that says what is there
  await seedGoals(l, l.match, [l.teams[1]])
  await ok(a.db.from('matches').update({ team2_score: 0 }).eq('id', l.match))
  assert.equal(await score(l.match), '1-1')
})
await test('L4 a backup put back row by row through the API: right scores stay as they were, an old score comes back as its goals', async () => {
  const l = await newLeague()
  const [odd, right] = [await doneMatch(l, 2, 4, { match_number: 2 }), await doneMatch(l, 2, 1, { match_number: 3 })]
  await seedGoals(l, odd, [l.teams[0]]); await seedGoals(l, right, [l.teams[0], l.teams[1], l.teams[0]])
  const rows = {}
  for (const m of [odd, right]) {
    const [row, events] = [await matchRow(m), await eventsOf(m)]
    rows[m] = row
    await ok(admin.from('matches').delete().eq('id', m))
    await ok(admin.from('matches').insert(row))
    for (const e of events) await ok(admin.from('match_events').insert(e))
  }
  assert.deepEqual(await matchRow(right), rows[right])
  assert.equal(await score(odd), '1-0')
})

// ===== Deleting, and locks in general

await test('D1 a goal is taken back or moved while its match is deleted: both are done, and neither waits for the other for good', async () => {
  const before = await deadlocks()
  for (const what of ['match', 'session', 'match, goal moved']) {
    const l = await newLeague()
    const [goal] = await seedGoals(l, l.match, [l.teams[0]])
    const remove = what === 'session'
      ? () => connection(l.owner).from('matches').delete().eq('session_id', l.session) // HistoryPage
      : () => connection(l.owner).from('matches').delete().eq('id', l.match)
    const goals = connection(l.owner).from('match_events')
    const answers = await inOrder(l.match, [() => sent(remove()), () => sent((what.endsWith('moved') ? goals.update({ team_id: l.teams[1] }) : goals.delete()).eq('id', goal.id))])
    assert.deepEqual(answers.map((x) => [x.status, x.error?.code]), [[204, undefined], [204, undefined]], what)
  }
  assert.equal(await deadlocks(), before)
})
await test('D2 bookings deleted while four phones go on recording in them', async () => {
  const before = await deadlocks()
  const codes = {}
  for (const _ of range(12)) {
    const l = await newLeague()
    const matches = [l.match, await newMatch(l, { match_number: 2 }), await newMatch(l, { match_number: 3 })]
    const there = (await Promise.all(matches.map((m) => seedGoals(l, m, range(8).map((i) => l.teams[i % 2]))))).flat()
    const jobs = [
      ...there.map((e, i) => (db) => (i % 3 ? db.from('match_events').delete().eq('id', e.id) : db.from('match_events').update({ team_id: l.teams[i % 2 ? 0 : 1] }).eq('id', e.id))),
      ...range(16).map((i) => (db) => db.from('match_events').insert(goalRow(l, matches[i % 3], i, i % 4 ? {} : { event_type: 'assist', related_event_id: there[i].id }))),
      ...range(8).map((i) => (db) => db.from('matches').update(i % 2 ? { team1_score: i } : { timer_elapsed_seconds: i }).eq('id', matches[i % 3])),
    ].sort(() => Math.random() - 0.5)
    const recording = Promise.all(range(4).map(async (n) => {
      const db = connection(l.owner)
      for (const job of jobs.filter((_j, i) => i % 4 === n)) { const { error, status } = await job(db); if (error) { const c = `${status} ${error.code === 'P0001' ? error.message : error.code}`; codes[c] = (codes[c] ?? 0) + 1 } }
    }))
    await sleep(20 + Math.random() * 60)
    const db = connection(l.owner)
    await ok(db.from('matches').delete().eq('session_id', l.session))
    await ok(db.from('sessions').delete().eq('id', l.session))
    await recording
    assert.deepEqual(await ok(admin.from('match_events').select('id').eq('league_id', l.league)), [])
  }
  // The match is gone, or the goal of an assist was taken back. The same answers as without the migration.
  assert.deepEqual(Object.keys(codes).filter((c) => !['409 23503', '403 42501', '400 player belongs to another league'].includes(c)), [])
  assert.equal(await deadlocks(), before)
  return `12 bookings; answers other than "saved": ${JSON.stringify(codes)}`
})
await test('D3 a card, the clock and other matches don\'t wait for an undo that isn\'t finished, nor does another coach\'s undo', async () => {
  const [l, other] = [await newLeague(), await newLeague()]
  const second = await newMatch(l, { match_number: 2 })
  const [goal] = await seedGoals(l, l.match, [l.teams[0]])
  const [theirs] = await seedGoals(other, other.match, [other.teams[0]])
  const busy = new Session()
  await busy.run(`BEGIN; SELECT set_config('request.jwt.claims', '{"sub":"${l.owner.user}"}', true); DELETE FROM public.match_events WHERE id = '${goal.id}'`)
  const start = Date.now()
  const db = connection(l.owner)
  await ok(db.from('match_events').insert(goalRow(l, l.match, 0, { event_type: 'yellow_card' })))
  await ok(db.from('match_events').insert(goalRow(l, second)))
  await ok(db.from('matches').update({ timer_elapsed_seconds: 5 }).eq('id', second))
  await ok(connection(other.owner).from('match_events').delete().eq('id', theirs.id))
  const took = Date.now() - start
  await busy.run('ROLLBACK'); busy.close()
  assert.equal(await score(other.match), '0-0')
  return `four requests beside it: ${took} ms`
})
await test('D4 a server task without an account (a repair, a rehearsal) that took a goal back and is still open holds up no other league', async () => {
  const [l, other] = [await newLeague(), await newLeague()]
  const [goal] = await seedGoals(l, l.match, [l.teams[0]])
  const [theirs, moved] = await seedGoals(other, other.match, [other.teams[0], other.teams[1]])
  const second = await newMatch(other, { match_number: 2 })
  const busy = new Session()
  await busy.run(`BEGIN; DELETE FROM public.match_events WHERE id = '${goal.id}'`)
  const start = Date.now()
  const db = connection(other.owner)
  const answers = await Promise.race([
    Promise.all([
      sent(db.from('match_events').delete().eq('id', theirs.id)),
      sent(db.from('match_events').update({ team_id: other.teams[0] }).eq('id', moved.id)),
      sent(db.from('matches').delete().eq('id', second)),
    ]),
    sleep(3000).then(() => null),
  ])
  const took = Date.now() - start
  await busy.run('ROLLBACK'); busy.close()
  assert.ok(answers, `the other league waited: ${took} ms`)
  assert.deepEqual(answers.map((x) => x.error), [null, null, null])
  assert.equal(await score(other.match), '1-0')
  return `three requests of another league beside it: ${took} ms`
})
await test('D5 a league deleted by the server while its owner takes a goal back: both are done; at worst Postgres ends one of them (40P01) and it is sent again', async () => {
  const seen = []
  for (const _ of range(3)) {
    const l = await newLeague()
    const [goal] = await seedGoals(l, l.match, [l.teams[0]])
    const deleteLeague = () => sent(admin.from('leagues').delete().eq('id', l.league)) // the function delete-league
    const undo = () => sent(connection(l.owner).from('match_events').delete().eq('id', goal.id))
    const answers = await inOrder(l.match, [deleteLeague, undo])
    const codes = answers.map((x) => `${x.status}${x.error ? ` ${x.error.code}` : ''}`)
    // 500 is what both outboxes send again later
    assert.ok(codes.every((c) => c === '204' || c === '500 40P01'), codes.join(' '))
    if (codes[0] !== '204') assert.equal((await deleteLeague()).status, 204)
    if (codes[1] !== '204') assert.equal((await undo()).status, 204)
    assert.deepEqual(await ok(admin.from('match_events').select('id').eq('league_id', l.league)), [])
    seen.push(codes.join(' and '))
  }
  return seen.join('; ')
})

await test('R1 a long mixed run: every score is its goals afterwards', async () => {
  const seconds = Number(process.env.SECONDS ?? 30)
  const before = await deadlocks()
  const leagues = await Promise.all(range(3).map(() => newLeague()))
  const matches = []
  for (const l of leagues) matches.push({ l, m: l.match }, { l, m: await newMatch(l, { match_number: 2 }) }, { l, m: await newMatch(l, { match_number: 3 }) })
  const known = new Map(matches.map(({ m }) => [m, []]))
  const times = [], codes = {}, ended = new Set()
  const timed = async (query) => {
    const start = performance.now()
    const { error, status } = await query
    times.push(performance.now() - start)
    if (error) codes[`${status} ${error.code}`] = (codes[`${status} ${error.code}`] ?? 0) + 1
    return !error
  }
  const end = Date.now() + seconds * 1000
  await Promise.all(range(12).map(async (n) => {
    const l = leagues[n % 3]
    const db = connection(l.owner)
    const mine = matches.filter((x) => x.l === l).map((x) => x.m)
    while (Date.now() < end) {
      const m = pick(mine), goals = known.get(m), e = pick(goals), r = Math.random()
      if (r < 0.32) {
        const row = goalRow(l, m, Math.floor(Math.random() * 4), { event_type: pick(GOALS) })
        if (await timed(db.from('match_events').insert(row))) {
          goals.push(row.id)
          if (Math.random() < 0.5) await timed(db.from('match_events').insert(goalRow(l, m, 1, { event_type: 'assist', related_event_id: row.id })))
        }
        await timed(db.from('matches').update({ [pick(['team1_score', 'team2_score'])]: Math.floor(Math.random() * 9) }).eq('id', m))
      } else if (r < 0.52 && e) {
        await timed(db.from('match_events').delete().eq('related_event_id', e))
        await timed(db.from('match_events').delete().eq('id', e))
        goals.splice(goals.indexOf(e), 1)
      } else if (r < 0.62 && e) await timed(db.from('match_events').update({ team_id: pick(l.teams) }).eq('id', e))
      else if (r < 0.70 && e) await timed(db.from('match_events').update({ match_id: pick(mine) }).eq('id', e))
      else if (r < 0.76 && e) await timed(db.from('match_events').update({ event_type: pick([...GOALS, 'interception']) }).eq('id', e))
      else if (r < 0.90) await timed(db.from('matches').update({ timer_status: 'paused', timer_elapsed_seconds: Math.floor(Math.random() * 400) }).eq('id', m))
      else if (r < 0.95) await timed(db.from('match_events').insert(goalRow(l, m, 2, { event_type: pick(['yellow_card', 'interception', 'swap']) })))
      else if (r < 0.955 && Date.now() > end - seconds * 500) { ended.add(m); await timed(phone(l, m).finish(l.teams[0])) }
      else await timed(db.from('matches').update({ team1_score: 1, team2_score: 1 }).eq('id', m).neq('status', 'completed'))
    }
  }))
  let total = 0
  for (const { m } of matches) { const row = await scoreIsRight(m); total += row.team1_score + row.team2_score }
  const most = await sql(`SELECT max(n) FROM (SELECT count(*) AS n FROM public.match_events WHERE match_id IN (${matches.map(({ m }) => `'${m}'`).join(', ')}) GROUP BY match_id) x`)
  // A clock change after the end; the assist of a goal that another phone took back, or the other way round
  assert.deepEqual(Object.keys(codes).filter((c) => !['400 P0001', '409 23503'].includes(c)), [])
  assert.equal(await deadlocks(), before)
  times.sort((x, y) => x - y)
  const at = (q) => Math.round(times[Math.floor((times.length - 1) * q)])
  return `${times.length} requests in ${seconds} s on 12 connections; ${total} goals counted in ${matches.length} matches, ${ended.size} of them ended on the way; up to ${most} events in one match
answers other than "saved": ${JSON.stringify(codes)}; deadlocks: 0
milliseconds: half within ${at(0.5)}, 95 of 100 within ${at(0.95)}, 99 of 100 within ${at(0.99)}, the longest ${at(1)}`
})

// ===== Rights, messages, the census, and back

await test('X1 visitors, other owners, the superadmin and a disabled owner get exactly the answers they got before', async () => {
  const seen = await strangers()
  if (today.strangers) assert.deepEqual(seen, today.strangers)
  // Nor can they hold anybody up: with the match and the turns taken, they are answered at once
  const [l, other] = [await newLeague(), await newLeague()]
  const [goal] = await seedGoals(l, l.match, [l.teams[0]])
  const busy = new Session()
  await busy.run(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('score_from_events ${l.owner.user}', 0)); SELECT 1 FROM public.matches WHERE id = '${l.match}' FOR UPDATE`)
  const start = Date.now()
  for (const query of [
    visitor().from('match_events').insert(goalRow(l, l.match)), visitor().from('match_events').delete().eq('id', goal.id), visitor().from('matches').delete().eq('id', l.match),
    other.owner.db.from('match_events').insert(goalRow(l, l.match)),
  ]) await query
  const took = Date.now() - start
  await busy.run('ROLLBACK'); busy.close()
  assert.ok(took < 2000, `they waited: ${took} ms`)
  for (const [name, args] of [['score_follows_goals', {}], ['take_turns_deleting', {}], ['score_is_counted', {}]]) {
    const { error } = await l.owner.db.rpc(name, args)
    assert.ok(['42501', 'PGRST202'].includes(error?.code), `${name}: ${error?.code}`)
  }
  return `${Object.keys(seen).length} kinds of account, ${seen.visitor.length} requests each; four more beside a locked match: ${took} ms`
})
await test('X2 only the database\'s own work, migrations and the service login may change a finished match: any other role is held to the rules, and no function an app can reach writes matches with more rights', async () => {
  const l = await newLeague()
  const done = await doneMatch(l, 1, 0, { match_number: 2 })
  await seedGoals(l, done, [l.teams[0]])
  // A role that is neither a visitor nor a login, as a later API role could be
  await sql('DROP ROLE IF EXISTS score_probe; CREATE ROLE score_probe NOLOGIN IN ROLE authenticated; GRANT score_probe TO postgres')
  const as = (statement) => sqlText(`BEGIN; SET LOCAL ROLE score_probe; SELECT set_config('request.jwt.claims', '{"sub":"${l.owner.user}"}', true);
    ${statement}; ROLLBACK`)
  try {
    assert.match(await as(`UPDATE public.matches SET status = 'active', timer_status = 'running' WHERE id = '${done}'`), /This match is over/)
    assert.match(await as(`UPDATE public.matches SET team1_score = 4 WHERE id = '${done}' RETURNING 'score ' || team1_score || '-' || team2_score`), /^score 1-0$/m)
  } finally { await sql('DROP ROLE score_probe') }
  // A SECURITY DEFINER function runs as its owner, who may change anything: none that an app can call or a
  // trigger runs may write matches, except the count
  const writers = await sql(`SELECT string_agg(proname, ',' ORDER BY proname) FROM pg_proc WHERE prosecdef AND pronamespace = 'public'::regnamespace
    AND (prorettype = 'trigger'::regtype OR has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE'))
    AND prosrc ~* '(update|insert\\s+into|delete\\s+from)\\s+(public\\.)?matches\\M'`)
  assert.equal(writers, 'score_follows_goals')
})
await test('C1 the census is one plain SELECT that finds every kind of disagreement, shows no names or ids, and writes nothing', async () => {
  const read = (name) => readFileSync(join(import.meta.dirname, name), 'utf8').replaceAll('\r\n', '\n')
  const [file, idsFile] = [read('census.sql'), read('census-ids.sql')]
  const plans = []
  for (const text of [file, idsFile]) {
    const code = text.replace(/--[^\n]*/g, '').trim()
    // One statement, so the SQL Editor shows its result: no transaction, no setting, no function of the app
    assert.match(code, /^(WITH|SELECT)\s/)
    assert.equal(code.replace(/;$/, '').includes(';'), false, 'one statement')
    assert.doesNotMatch(code, /\b(BEGIN|COMMIT|ROLLBACK|SET|INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|GRANT|TRUNCATE|SHARE)\b/i)
    assert.doesNotMatch(code, /public\.\w+\s*\(/)
    // Postgres plans it as reading only: nothing that writes or locks rows
    const plan = await sql(`EXPLAIN (FORMAT JSON) ${code.replace(/;$/, '')}`)
    assert.doesNotMatch(plan, /ModifyTable|LockRows/)
    plans.push(JSON.parse(plan)[0].Plan['Node Type'])
  }
  const rows = async () => Object.fromEntries((await sql(file)).split('\n').map((line) => { const c = line.split('|'); return [c.slice(0, 3).join('|'), Number(c[3])] }))
  const before = await rows()
  const l = await newLeague()
  await ok(admin.from('sessions').update({ date: '2026-10-04' }).eq('id', l.session))
  const [green, blue, yellow] = l.teams
  const seed = async (n, score1, score2, goals, more) => seedGoals(l, await doneMatch(l, score1, score2, { match_number: n, ...more }), goals)
  await seed(2, 5, 3, []) // no goals at all
  await seed(3, 2, 0, [green]) // a goal missing
  await seed(4, 1, 0, [green, green]) // a goal not counted
  await seed(5, 1, 1, [green, green]) // one too many and one too few
  await seed(6, 1, 0, [green], { winner_team_id: blue }) // the loser won
  await seed(7, 1, 1, [green, blue], { is_draw: false })
  await seed(7, 1, 0, [green, yellow]) // the same number again, and a goal of a team that isn't playing
  await seed(8, 1, 0, [green]) // nothing wrong
  const contentNow = await content()
  const after = await rows()
  const grown = Object.fromEntries(Object.entries(after).filter(([k, n]) => n !== (before[k] ?? 0)).map(([k, n]) => [k, n - (before[k] ?? 0)]))
  assert.deepEqual(grown, {
    '1 matches in all|active|': 1,
    '1 matches in all|completed|': 8,
    '2 score is not the goals on the timeline|total|': 4,
    '2 score is not the goals on the timeline|completed, 2026-10|no goal on the timeline at all': 1,
    '2 score is not the goals on the timeline|completed, 2026-10|score is higher: goals are missing on the timeline': 1,
    '2 score is not the goals on the timeline|completed, 2026-10|score is lower: goals were not counted': 1,
    '2 score is not the goals on the timeline|completed, 2026-10|higher for one team, lower for the other': 1,
    '3 ended, but the result does not fit the score|total|': 2,
    '3 ended, but the result does not fit the score|completed, 2026-10|one team has more goals, and the result says otherwise': 1,
    '3 ended, but the result does not fit the score|completed, 2026-10|level, and not marked as a draw': 1,
    '4 bookings with a match number used more than once|total|': 1,
    '5 goals for a team that is not playing the match|total|': 1,
  })
  const text = await sql(file)
  for (const secret of ['Test', 'test.invalid', l.league, l.match, l.session, l.owner.user]) assert.ok(!text.includes(secret))
  // The part with ids is a file of its own
  const ids = await sql(idsFile)
  assert.ok(ids.includes(l.session) && !ids.includes('Test'))
  assert.equal(await content(), contentNow)
  return `${Object.keys(after).length} lines of answer; plans start with ${plans.join(' and ')}, nothing that writes or locks`
})

await test('Z0 the rollback waits for nobody longer than 0.8 s, also for a page that is reading, and then changes nothing', async () => {
  const reader = new Session()
  await reader.run('BEGIN; SELECT count(*) FROM public.matches')
  try { await assert.rejects(takeBack, /lock timeout/) } finally { await reader.run('ROLLBACK'); reader.close() }
  assert.equal(await isInstalled(), true)
})
const contentWith = await content()
await takeBack()
await test('Z1 the rollback leaves the schema as it was before and every row as it is; a second one changes nothing', async () => {
  assert.equal(schemaDump(), schemaBefore)
  assert.equal(await content(), contentWith)
  await takeBack()
  assert.equal(schemaDump(), schemaBefore)
  assert.equal(await content(), contentWith)
  return `${schemaBefore.split('\n').length} lines of schema compared`
})
finish()
