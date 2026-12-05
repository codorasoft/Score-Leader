// PROTOTYPE, NOT DEPLOYED. Tests steps 1, 1b and 2 of docs/superpowers/specs/2026-12-04-match-sync-design.md:
// the database counts the score, match numbers exist once, and the interim functions. Several real connections
// at once, real logins, the real security rules, and the pitch outbox of the repo. It installs the .sql files
// into the throwaway stack of stack.mjs and takes them out again:
//   node docs/superpowers/prototypes/match-sync/check.mjs
// With OUTBOX_FILE=<path> the phones use another version of src/lib/outbox.ts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Session, admin, claim, eventsOf, finish, id, install, matchRow, newLeague, ok, phone, schemaDump, score, sleep, sql, teamOf, together, visitor, waitingForLock, webApp } from './lib.mjs'

const range = (n) => [...Array(n).keys()]
const shuffled = (list) => list.map((x) => [Math.random(), x]).sort(([a], [b]) => a - b).map(([, x]) => x)
const goalsOf = (events, team) => events.filter((e) => e.team_id === team && ['goal', 'penalty_goal', 'own_goal'].includes(e.event_type)).length
async function scoreIsRight(matchId) {
  const [m, events] = [await matchRow(matchId), await eventsOf(matchId)]
  assert.deepEqual([m.team1_score, m.team2_score], [goalsOf(events, m.team1_id), goalsOf(events, m.team2_id)], 'the score is the goals on the timeline')
  assert.deepEqual(events.filter((e) => e.related_event_id && !events.some((o) => o.id === e.related_event_id)), [], 'no half of an event')
  return m
}
const winnerFits = (m) => m.status !== 'completed' || (m.is_draw ? m.team1_score === m.team2_score : m.winner_team_id === (m.team1_score > m.team2_score ? m.team1_id : m.team2_id))
// Two phones of the same coach with the match open at 0-0
async function twoPhones() {
  const l = await newLeague()
  const [a, b] = [webApp(l.owner, l), webApp(l.owner, l)]
  await a.look(); await a.start(Date.now() - 120_000); await a.look(); await b.look()
  return { l, a, b, green: l.teams[0], blue: l.teams[1], yellow: l.teams[2], p: l.players }
}
const refusals = (app) => app.refused()

// Two visitors' pages: one listens as today, the other to `matches` only. What each hears of one action.
async function messages(l, action) {
  const heard = { today: 0, matchesOnly: 0 }
  const pages = [visitor(), visitor()]
  const on = (table, filter) => ({ event: '*', schema: 'public', table, filter })
  const join = (channel) => new Promise((done) => { channel.subscribe((status) => { if (status === 'SUBSCRIBED') done() }) })
  const options = { config: { postgres_changes_options: { wait: true } } }
  await join(pages[0].channel('a', options)
    .on('postgres_changes', on('matches', `session_id=eq.${l.session}`), () => { heard.today++ })
    .on('postgres_changes', on('match_events', `match_id=eq.${l.match}`), () => { heard.today++ }))
  await join(pages[1].channel('b', options).on('postgres_changes', on('matches', `session_id=eq.${l.session}`), () => { heard.matchesOnly++ }))
  for (let i = 0; i < 20 && !heard.matchesOnly; i++) { await ok(admin.from('matches').update({ queue: [] }).eq('id', l.match)); await sleep(700) }
  await sleep(1500)
  const counts = []
  for (const run of action) { heard.today = heard.matchesOnly = 0; await run(); await sleep(2000); counts.push({ ...heard }) }
  for (const page of pages) await page.removeAllChannels()
  return counts
}
const publicPage = async () => {
  const { l, a, green, p } = await twoPhones()
  return messages(l, [() => a.goal(p[0], green, 60, p[1]), () => a.card(p[0], green), () => a.undo(a.screen.events.at(-1))])
}
const spoken = (c) => `today's page ${c.map((x) => x.today).join(', ')}; a page listening to matches only ${c.map((x) => x.matchesOnly).join(', ')}`

// ===== Before anything is installed: everything there is, to compare with at the end

const trafficBefore = await publicPage()
const schemaBefore = schemaDump()
// An old match whose score was never only its events: 5-3 with one goal on the timeline, and finished
const old = await newLeague()
const oldEvent = { id: id(), match_id: old.match, player_id: old.players[0], team_id: old.teams[0], event_type: 'goal', period: 1, minute: 4, elapsed_seconds: 240 }
await ok(admin.from('match_events').insert(oldEvent))
await ok(admin.from('matches').update({ team1_score: 5, team2_score: 3, status: 'completed', winner_team_id: old.teams[0], timer_elapsed_seconds: 420, period_seconds: [420] }).eq('id', old.match))
const TABLES = ['leagues', 'players', 'sessions', 'session_players', 'teams', 'team_players', 'matches', 'match_events']
// The content of every table of the game, without the given columns
const dataOf = (without = []) => sql(TABLES.map((t) => `SELECT '${t}', md5(coalesce(string_agg((to_jsonb(x) - ARRAY[${without.map((c) => `'${c}'`).join(',')}]::text[])::text, '' ORDER BY to_jsonb(x)::text), '')) FROM public.${t} x`).join(' UNION ALL ') + ' ORDER BY 1')
const dataBefore = await dataOf()

// ===== Step 1: the database keeps the score, the app is the one of today

await install('1-score-from-events.sql')

await claim('S0 installing step 1 changes no row: old scores stay as they are', async () => {
  assert.equal(await dataOf(['state_version']), dataBefore)
  assert.equal(await score(old.match), '5-3')
})

await claim('S1 two phones with the app of today: both goals count at once, half an action is enough, nothing is reported refused', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green)
  await b.goal(p[1], green) // its screen says 0-0, so it sends 1 as the score
  assert.equal(await score(l.match), '2-0')
  await a.look()
  a.net.cutAfter = a.sent.length + 1
  await a.goal(p[0], green)
  assert.equal(await score(l.match), '3-0')
  a.net.cutAfter = 0; a.net.online = true
  assert.equal(await a.outbox.flush(), true)
  await a.look()
  await a.undo((await eventsOf(l.match)).at(-1))
  assert.equal(await score(l.match), '2-0')
  await scoreIsRight(l.match)
  assert.deepEqual([refusals(a), refusals(b)], [0, 0])
})

await claim('S2 counting without locking the match first loses a goal; with the lock it does not', async () => {
  const race = async () => {
    const l = await newLeague()
    const row = (player) => `INSERT INTO public.match_events (match_id, player_id, team_id, event_type) VALUES ('${l.match}', '${player}', '${l.teams[0]}', 'goal')`
    const [one, two] = [new Session(), new Session()]
    await one.run(`BEGIN; ${row(l.players[0])}`)
    const second = two.run(row(l.players[1]))
    await waitingForLock(1)
    await one.run('COMMIT')
    await second
    one.close(); two.close()
    return score(l.match)
  }
  const good = await sql(`SELECT pg_get_functiondef('public.lock_match_of_event()'::regprocedure)`)
  const bad = good.replace(/PERFORM 1 FROM public.matches[^\n]*\n/, '')
  assert.notEqual(bad, good)
  await sql(bad)
  const before = await race()
  await sql(good)
  assert.equal(before, '1-0')
  assert.equal(await race(), '2-0')
  return 'same two overlapping inserts: 1-0 without the lock, 2-0 with it'
})

await claim('S3 goals, undos, changed goals, goals moved to another match, old scores, clocks and row locks, all at once', async () => {
  let requests = 0
  const failures = []
  for (const _ of range(6)) {
    const l = await newLeague()
    const second = id()
    await ok(admin.from('matches').insert({ ...(({ state_version: _v, created_at: _c, ...m }) => m)(await matchRow(l.match)), id: second, match_number: 2 }))
    const db = range(10).map(() => phone(l.owner).db)
    const goal = (i) => ({ id: id(), match_id: i % 3 ? l.match : second, player_id: l.players[i % 4], team_id: l.teams[Math.floor((i % 4) / 2)], event_type: 'goal', period: 1, elapsed_seconds: i, related_event_id: null })
    const there = range(40).map(goal)
    await ok(admin.from('match_events').insert(there))
    const lockers = range(2).map(() => new Session())
    const jobs = shuffled([
      ...range(30).map((i) => (c) => c.from('match_events').insert(goal(i))),
      ...there.slice(0, 12).map((e) => (c) => c.from('match_events').delete().eq('id', e.id)),
      ...there.slice(12, 20).map((e) => (c) => c.from('match_events').update({ team_id: e.team_id === l.teams[0] ? l.teams[1] : l.teams[0] }).eq('id', e.id)),
      ...there.slice(20, 28).map((e) => (c) => c.from('match_events').update({ match_id: e.match_id === l.match ? second : l.match }).eq('id', e.id)),
      ...there.slice(28, 34).map((e) => (c) => c.from('match_events').update({ event_type: 'interception' }).eq('id', e.id)),
      ...there.slice(34).map((e) => (c) => c.from('match_events').update({ suspension_ended_at: new Date().toISOString() }).eq('id', e.id)),
      ...range(12).map((i) => (c) => c.from('matches').update({ team1_score: i }).eq('id', i % 2 ? second : l.match)),
      ...range(6).map((i) => (c) => c.from('matches').update({ timer_status: 'paused', timer_elapsed_seconds: i }).eq('id', l.match)),
      ...range(10).map((i) => () => lockers[i % 2].busy = (lockers[i % 2].busy ?? Promise.resolve()).then(() => lockers[i % 2].run(`BEGIN; SELECT 1 FROM public.matches WHERE id = '${i % 3 ? l.match : second}' FOR UPDATE; SELECT pg_sleep(0.01); COMMIT`))),
    ])
    const answers = await Promise.all(jobs.map((job, i) => job(db[i % 10])))
    requests += jobs.length
    failures.push(...answers.filter((x) => x?.error).map((x) => `${x.error.code} ${x.error.message}`), ...answers.filter((x) => typeof x === 'string' && x.includes('ERROR')))
    lockers.forEach((s) => s.close())
    for (const m of [l.match, second]) await scoreIsRight(m)
    const left = [...await eventsOf(l.match), ...await eventsOf(second)]
    assert.equal(left.length, 40 + 30 - 12)
    assert.equal(left.filter((e) => e.event_type === 'goal').length, 40 + 30 - 12 - 6)
  }
  assert.deepEqual(failures, [])
  return `${requests} requests in 6 rounds, no error, no deadlock, both matches right every time`
})

await claim('S4 a finished match stays finished and keeps its clock; correcting and deleting by hand still work', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  await a.goal(p[0], green)
  b.net.online = false
  await b.start(Date.now())
  await b.clock({ timer_status: 'paused', timer_elapsed_seconds: 5, timer_started_at: null })
  assert.equal((await a.finish(green)).error, null)
  b.net.online = true
  await b.outbox.flush()
  const m = await scoreIsRight(l.match)
  assert.deepEqual([m.status, m.timer_status, m.timer_elapsed_seconds], ['completed', 'stopped', 420])
  assert.equal(refusals(b), 2)
  // The session page: goals added to a finished match, then the result
  for (const player of [p[2], p[3]]) await ok(a.db.from('match_events').insert({ match_id: l.match, period: 1, player_id: player, team_id: blue, event_type: 'goal' }))
  await ok(a.db.from('matches').update({ team1_score: 1, team2_score: 2, winner_team_id: blue }).eq('id', l.match))
  const corrected = await scoreIsRight(l.match)
  assert.ok(winnerFits(corrected))
  await ok(a.db.from('matches').delete().eq('id', l.match))
  assert.deepEqual(await eventsOf(l.match), [])
})

await claim('S5 repairs and migrations: an old score that isn\'t its events survives them, and they may touch finished matches', async () => {
  await sql(`UPDATE public.match_events SET period = 1, minute = 4, elapsed_seconds = 241`) // every event there is
  assert.equal(await score(old.match), '5-3')
  // A card added to it, a red card's early return: no goal, so no counting
  const card = { id: id(), match_id: old.match, player_id: old.players[1], team_id: old.teams[0], event_type: 'red_card', period: 1 }
  const mine = phone(old.owner).db
  await ok(mine.from('match_events').insert(card))
  await ok(mine.from('match_events').update({ suspension_ended_at: new Date().toISOString() }).eq('id', card.id))
  await ok(mine.from('match_events').delete().eq('id', card.id))
  assert.equal(await score(old.match), '5-3')
  // As the migration 20261005000001 did with clocks, and a service login with a score
  assert.doesNotMatch(await sql(`UPDATE public.matches SET timer_elapsed_seconds = 419 WHERE id = '${old.match}'`), /ERROR/)
  await ok(admin.from('matches').update({ timer_elapsed_seconds: 420, team1_score: 6 }).eq('id', old.match))
  assert.equal(await score(old.match), '6-3')
  await ok(admin.from('matches').update({ team1_score: 5 }).eq('id', old.match))

  // A backup put back row by row
  const [m, events] = [await matchRow(old.match), await eventsOf(old.match)]
  const putBack = async (prepared) => {
    await ok(admin.from('matches').delete().eq('id', old.match))
    if (prepared) await sql('ALTER TABLE public.match_events DISABLE TRIGGER match_events_set_score')
    await ok(admin.from('matches').insert(m))
    await ok(admin.from('match_events').insert(events))
    if (prepared) await sql('ALTER TABLE public.match_events ENABLE TRIGGER match_events_set_score')
    return score(old.match)
  }
  const careless = await putBack(false)
  const careful = await putBack(true)
  assert.deepEqual([careless, careful], ['1-0', '5-3'])
  return 'restored row by row: 1-0 with the trigger on, 5-3 with it off as the file says; so a restore must switch it off'
})

await claim('S6 what a visitor\'s page hears: goal with assist, card, undo of the card', async () => {
  const after = await publicPage()
  assert.equal(trafficBefore[2].today, 0)
  assert.ok(after[2].matchesOnly > 0)
  return `messages before step 1: ${spoken(trafficBefore)}\nafter it: ${spoken(after)}`
})

// ===== Step 1b: a match number exists once

await claim('N0 while a session has a number twice, step 1b installs nothing, and its query names the session', async () => {
  const l = await newLeague()
  await ok(admin.from('matches').insert({ session_id: l.session, match_number: 1, period: 1, team1_id: l.teams[0], team2_id: l.teams[1] }))
  const file = readFileSync(join(import.meta.dirname, '1b-match-numbers.sql'), 'utf8')
  assert.match(await sql(`BEGIN; ${file}; COMMIT`), /could not create unique index/)
  const query = /SELECT session_id.*;/.exec(file)[0]
  assert.ok((await sql(query)).includes(l.session))
})
// Only on this throwaway database (today.mjs leaves such matches as well)
await sql(`DELETE FROM public.matches WHERE match_number > 0 AND (session_id, match_number) IN (SELECT session_id, match_number FROM public.matches GROUP BY 1, 2 HAVING count(*) > 1)`)
await install('1b-match-numbers.sql')

await claim('N1 "Start next match" on two phones makes one match; an end of match that collides with it works when tapped again', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  await a.goal(p[0], green)
  const next = (app, n) => app.db.from('matches').insert({ session_id: l.session, match_number: n, period: 1, team1_id: green, team2_id: blue, queue: [], status: 'pending' })
  const two = await Promise.all([next(a, 5), next(b, 5)])
  assert.deepEqual(two.map((x) => x.status).sort(), [201, 409])
  // The next match is being set up by hand (not committed yet) while the app ends this one
  const other = new Session()
  await other.run(`BEGIN; INSERT INTO public.matches (session_id, match_number, period, team1_id, team2_id, status) VALUES ('${l.session}', 2, 1, '${green}', '${blue}', 'pending')`)
  const ending = a.finish(green).then((x) => x)
  await waitingForLock(1)
  await other.run('COMMIT'); other.close()
  const first = await ending
  assert.equal(first.error.code, '23505')
  assert.equal((await matchRow(l.match)).status, 'active') // nothing of it was saved
  const again = await a.finish(green)
  assert.equal(again.error, null)
  assert.equal((await ok(admin.from('matches').select('id').eq('session_id', l.session).eq('match_number', 2)))[0].id, again.data)
})

// ===== Step 2: the interim functions, sent by the app's own outbox

await install('2-interim.sql')

await claim('I1 swaps: two phones at once, only one fits; teams stay even; sent twice counts once', async () => {
  for (const _ of range(5)) {
    const { l, a, b, green, blue, yellow, p } = await twoPhones()
    await together(l.match, () => [a.swapNew(p[0], green, p[2], blue), b.swapNew(p[0], green, p[4], yellow)])
    const sizes = await Promise.all(l.teams.map(async (t) => (await ok(admin.from('team_players').select('player_id').eq('team_id', t))).length))
    assert.deepEqual(sizes, [2, 2, 2])
    assert.equal((await eventsOf(l.match)).length, 2)
    assert.equal(refusals(a) + refusals(b), 1)
  }
  const { l, a, green, blue, p } = await twoPhones()
  const swap = id()
  await together(l.match, () => [a.swapNew(p[0], green, p[2], blue, swap), webApp(l.owner, l).swapNew(p[0], green, p[2], blue, swap)])
  assert.equal(await a.swapNew(p[0], green, p[2], blue, swap), 'sent')
  assert.deepEqual([await teamOf(p[0]), await teamOf(p[2]), refusals(a)], [[blue], [green], 0])
  assert.equal((await eventsOf(l.match)).length, 2)
})

await claim('I2 undo: the event it names, with its assist, once; a chain of swaps only from its end', async () => {
  const { l, a, b, green, blue, yellow, p } = await twoPhones()
  await a.goal(p[0], green, 60, p[1]); await a.goal(p[0], green)
  const [goal] = (await eventsOf(l.match)).filter((e) => e.event_type === 'goal')
  await together(l.match, () => [a.undoNew(goal.id), b.undoNew(goal.id)])
  assert.equal(await score(l.match), '1-0')
  assert.equal((await eventsOf(l.match)).length, 1)
  const [one, two] = [id(), id()]
  await a.swapNew(p[0], green, p[2], blue, one); await a.swapNew(p[0], blue, p[4], yellow, two)
  await a.undoNew(one)
  assert.equal(refusals(a), 1)
  await a.undoNew(two); await a.undoNew(one)
  assert.equal(refusals(a), 1)
  assert.deepEqual([await teamOf(p[0]), await teamOf(p[2]), await teamOf(p[4])], [[green], [blue], [yellow]])
  await scoreIsRight(l.match)
  // The same goal taken back by an old tab and by the new app at the same moment
  for (const i of range(12)) {
    await a.goal(p[0], green, 60, p[1])
    const last = (await eventsOf(l.match)).filter((e) => e.event_type === 'goal').at(-1)
    const n = a.sent.length
    await b.look()
    const was = b.sent.length
    // As the app does it (the assist, the goal, the score), and the goal alone, which its assist still holds
    const alone = () => b.db.from('match_events').delete().eq('id', last.id).then(({ error }) => assert.ok([undefined, '23503'].includes(error?.code), error?.message))
    const old = () => (i % 3 ? b.undo(last) : alone())
    await together(l.match, () => (i % 2 ? [a.undoNew(last.id), old()] : [old(), a.undoNew(last.id)]))
    assert.deepEqual([...a.sent.slice(n), ...b.sent.slice(was)].filter((status) => status >= 500), [], 'no deadlock')
    await scoreIsRight(l.match)
    assert.equal((await eventsOf(l.match)).some((e) => e.id === last.id), false)
  }
})

await claim('I3 the clock changes only from what the phone saw: a late pause is refused, a phone alone without signal is not', async () => {
  const { l, a, b } = await twoPhones()
  const paused = (s) => ({ timer_status: 'paused', timer_elapsed_seconds: s, timer_started_at: null })
  const running = () => ({ timer_status: 'running', timer_started_at: new Date().toISOString() })
  b.net.online = false
  await b.clockNew(paused(120)); await b.clockNew(running())
  await a.clockNew(paused(300)); await a.clockNew(running())
  const before = await matchRow(l.match)
  b.net.online = true
  await b.outbox.flush()
  assert.deepEqual(await matchRow(l.match), before)
  assert.equal(refusals(b), 2)
  // The same without anybody in between: pause, on, pause, recorded without signal, sent later, and sent twice
  await a.look(); a.net.online = false
  await a.clockNew(paused(310)); await a.clockNew(running()); await a.clockNew(paused(330))
  const last = a.outbox.pending().at(-1)
  a.net.online = true
  assert.equal(await a.outbox.flush(), true)
  assert.equal((await a.db.from(last.table).insert(last.row)).error, null)
  assert.deepEqual([refusals(a), (await matchRow(l.match)).timer_elapsed_seconds], [0, 330])
  // Two phones tap at the same moment
  await a.look(); await b.look()
  const n = refusals(a) + refusals(b)
  await together(l.match, () => [a.clockNew(running()), b.clockNew({ ...running(), timer_started_at: new Date(Date.now() + 5).toISOString() })])
  assert.equal(refusals(a) + refusals(b), n + 1)
})

await claim('I4 the end of a match: only on the score the coach saw, and the second phone gets the stored result', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  await b.goal(p[2], blue)
  const no = await a.endNew(green) // its screen still says 0-0
  assert.deepEqual([no.result, no.match.team2_score, no.match.status, no.next_match_id], ['score_differs', 1, 'active', null])
  await a.goal(p[0], green); await a.look(); await b.look()
  // Level: the two coaches counted the shoot-out differently
  const kicks = (one, two) => ({ is_draw: true, draw_resolved_by: 'penalties', penalties_team1: one, penalties_team2: two })
  const answers = await together(l.match, () => [a.endNew(blue, kicks(2, 3)), b.endNew(green, kicks(3, 2))])
  assert.deepEqual(answers.map((x) => x.result).sort(), ['over_already', 'saved'])
  assert.deepEqual(answers[0].match, answers[1].match)
  assert.equal(answers[0].next_match_id, answers[1].next_match_id)
  return `one saved its result, the other got "over_already" with the same match row`
})

await claim('I5 a goal against the end of the match, old app and new: the winner never contradicts the score', async () => {
  const seen = {}
  for (const i of range(20)) {
    const { l, a, b, green, blue, p } = await twoPhones()
    await a.goal(p[0], green)
    await b.look(); await a.look()
    // b's two goals turn the match while a ends it; every other time a still has the app of today
    const [, , end] = await Promise.all([b.goal(p[2], blue), b.goal(p[3], blue), i % 2 ? a.endNew(green) : a.finish(green).then((x) => ({ result: x.error ? 'refused' : 'saved' }))])
    const m = await scoreIsRight(l.match)
    const text = `${i % 2 ? 'new app' : 'old app'}: end ${end.result}, ${m.team1_score}-${m.team2_score}${refusals(b) ? ', late goals refused' : ''}`
    seen[text] = (seen[text] ?? 0) + 1
    assert.ok(winnerFits(m), text)
    assert.equal(m.status === 'completed', end.result === 'saved', text)
    assert.equal(refusals(b) > 0, m.team2_score < 2, text) // what isn't in the score was reported
  }
  return Object.entries(seen).map(([text, n]) => `${n}x ${text}`).join('\n')
})

await claim('I6 late goals and cards are refused and reported, also from an old app; corrections and lost answers are not', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  await a.goal(p[0], green)
  b.net.online = false
  await b.goal(p[2], blue); await b.goal(p[3], blue); await b.card(p[2], blue)
  await a.look()
  assert.equal((await a.endNew(green)).result, 'saved')
  b.net.online = true
  await b.outbox.flush()
  const m = await scoreIsRight(l.match)
  assert.deepEqual([await score(l.match), winnerFits(m), refusals(b)], ['1-0', true, 5]) // two goals with their scores, one card
  // The goal that counted, sent again because its answer was lost
  const [goal] = await eventsOf(l.match)
  const { league_id: _l, ...row } = goal
  assert.equal((await a.db.from('match_events').insert(row)).error.code, '23505') // which the outbox takes as sent
  // By hand on the session page: without the clock
  await ok(a.db.from('match_events').insert({ match_id: l.match, period: 1, player_id: p[2], team_id: blue, event_type: 'goal' }))
  assert.equal(await score(l.match), '1-1')
})

await claim('I7 other coaches and visitors can\'t use the functions, and a disabled coach changes nothing', async () => {
  const { l, a, green, blue, p } = await twoPhones()
  const other = await newLeague()
  const calls = (db) => [
    db.rpc('swap_players', { p_swap_id: id(), p_match_id: l.match, p_player_a: p[0], p_team_a: green, p_player_b: p[2], p_team_b: blue, p_period: 1, p_elapsed_seconds: 1, p_at: new Date().toISOString() }),
    db.rpc('undo_match_event', { p_match_id: l.match, p_event_id: id() }),
    db.rpc('set_match_clock', { p_match_id: l.match, p_seen: {}, p_new: {} }),
    db.rpc('end_match', { p_match_id: l.match, p_seen_score1: 0, p_seen_score2: 0, p_result: {} }),
  ]
  const before = await matchRow(l.match)
  for (const db of [phone(other.owner).db, visitor()]) for (const answer of await Promise.all(calls(db))) assert.ok(answer.error)
  await ok(admin.from('admin_profiles').update({ is_disabled: true }).eq('user_id', l.owner.user))
  for (const answer of await Promise.all(calls(a.db))) assert.ok(answer.error)
  await ok(admin.from('admin_profiles').update({ is_disabled: false }).eq('user_id', l.owner.user))
  assert.deepEqual(await matchRow(l.match), before)
  // A swap with a player of another league, or of another session
  const { error } = await a.db.rpc('swap_players', { p_swap_id: id(), p_match_id: l.match, p_player_a: p[0], p_team_a: green, p_player_b: other.players[2], p_team_b: other.teams[1], p_period: 1, p_elapsed_seconds: 1, p_at: new Date().toISOString() })
  assert.ok(error)
})

await claim('I8 still open after step 2: an old tab\'s swap, pause and undo work as before and can still do harm', async () => {
  const { a, b, l, green, blue, yellow, p } = await twoPhones()
  await a.swap(p[0], green, p[2], blue); await b.swap(p[4], yellow, p[2], blue)
  const sizes = await Promise.all(l.teams.map(async (t) => (await ok(admin.from('team_players').select('player_id').eq('team_id', t))).length))
  assert.notDeepEqual(sizes, [2, 2, 2])
  const [x, y] = [webApp(l.owner, l), webApp(l.owner, l)]
  await x.look(); await x.goal(p[1], green); await x.look(); await y.look()
  y.net.online = false
  await y.undo((await eventsOf(l.match)).find((e) => e.event_type === 'goal'))
  await x.endNew(green)
  y.net.online = true
  await y.outbox.flush()
  const m = await matchRow(l.match)
  assert.deepEqual([await score(l.match), winnerFits(m)], ['0-0', false])
  return 'teams of 3, 2 and 1 again, and a late undo from an old tab takes the only goal of a match that was won with it'
})

await claim('I9 the app can tell the database its version in a header that is sent anyway', async () => {
  await sql(`CREATE FUNCTION public.proto_header() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.headers', true)::json ->> 'x-client-info' $$; NOTIFY pgrst, 'reload schema'`)
  await sleep(1500)
  const { data } = await visitor().rpc('proto_header').setHeader('x-client-info', 'scoreleader/2026-12-04')
  const plain = (await visitor().rpc('proto_header')).data
  await sql('DROP FUNCTION public.proto_header()')
  assert.equal(data, 'scoreleader/2026-12-04')
  return `today it says "${plain}"`
})

// ===== Everything back

const dataWith = await dataOf(['state_version'])
await install('2-rollback.sql')
await install('1b-rollback.sql')
await install('1-rollback.sql')
await claim('Z1 the three rollbacks leave every object of the schema and every row as they were', async () => {
  assert.equal(schemaDump(), schemaBefore)
  assert.equal(await dataOf(), dataWith)
  return `${schemaBefore.split('\n').length} lines of schema compared, and the content of ${TABLES.length} tables`
})
finish()
