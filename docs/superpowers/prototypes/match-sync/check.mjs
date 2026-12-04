// PROTOTYPE, NOT DEPLOYED. Tests the risky claims of docs/superpowers/specs/2026-12-04-match-sync-design.md
// with several real connections at once, real logins and the real security rules. It installs
// 1-score-from-events.sql and 2-commands.sql into the throwaway stack of stack.mjs and takes them out again:
//   node docs/superpowers/prototypes/match-sync/check.mjs
// With OUTBOX_FILE=<path> the phones with "the web app of today" use another version of src/lib/outbox.ts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Session, admin, claim, closeAll, eventsOf, finish, id, matchRow, newAccount, newLeague, ok, phone, score, sleep, sql, teamOf, together, visitor, waitingForLock, webApp } from './lib.mjs'

const install = async (file) => {
  const answer = await sql(`BEGIN; ${readFileSync(join(import.meta.dirname, file), 'utf8')}; COMMIT; NOTIFY pgrst, 'reload schema'`)
  if (/ERROR/.test(answer)) { closeAll(); throw new Error(`${file}: ${answer}`) }
  await sleep(1500)
}
const range = (n) => [...Array(n).keys()]

// ===== Phones that send commands

function recorder(account, l, matchId = l.match) {
  const me = phone(account)
  const r = {
    ...me, match: matchId, epoch: 0, seq: 0,
    acquire: async (takeOver = false, label = 'phone') => {
      const answer = await ok(me.db.rpc('acquire_match_lease', { p_match_id: r.match, p_device_id: me.device, p_device_label: label, p_take_over: takeOver }))
      if (answer.status === 'granted') { r.epoch = answer.epoch; r.seq = Math.max(r.seq, answer.lastSeq) }
      return answer
    },
    // Recorded: it has its place in the order, whether or not it can be sent now
    make: (type, payload = {}, more = {}) => ({
      v: 1, commandId: id(), matchId: r.match, leagueId: l.league, deviceId: me.device, leaseEpoch: r.epoch, seq: ++r.seq,
      type, payload, occurredAt: new Date().toISOString(), clock: { period: 1, elapsedSeconds: 1 }, ...more,
    }),
    post: (list) => me.db.rpc('apply_match_commands', { p_commands: list }),
    send: async (...list) => (await ok(r.post(list))).results,
    one: async (...args) => (await r.send(r.make(...args)))[0],
  }
  return r
}
const states = (results) => results.map((r) => r.reason ?? r.status).join(', ')
const enable = (l) => ok(admin.from('match_sync_leagues').insert({ league_id: l.league }))
// A match under way: A records it, B is a second phone of the same coach
async function underWay(format) {
  const l = await newLeague(format)
  await enable(l)
  const [a, b] = [recorder(l.owner, l), recorder(l.owner, l)]
  assert.equal((await a.acquire()).status, 'granted')
  assert.equal((await a.one('clock_start', {}, { occurredAt: new Date(Date.now() - 100_000).toISOString() })).status, 'accepted')
  return { l, a, b, p: l.players, green: l.teams[0], blue: l.teams[1], yellow: l.teams[2] }
}
// What must always be true
async function consistent(matchId) {
  const [m, events] = [await matchRow(matchId), await eventsOf(matchId)]
  const goals = (team) => events.filter((e) => e.team_id === team && ['goal', 'penalty_goal', 'own_goal'].includes(e.event_type)).length
  assert.deepEqual([m.team1_score, m.team2_score], [goals(m.team1_id), goals(m.team2_id)], 'the score is the goals on the timeline')
  if (m.status === 'completed' && !m.is_draw) assert.equal(m.winner_team_id, m.team1_score > m.team2_score ? m.team1_id : m.team2_id, 'the winner has more goals')
  assert.deepEqual(events.filter((e) => e.related_event_id && !events.some((o) => o.id === e.related_event_id)), [], 'no half of an event')
  return m
}

// ===== Step 1: the database keeps the score, the app is the one of today

await install('1-score-from-events.sql')

await claim('S1 two phones with the app of today: both goals count at once, half an action is enough', async () => {
  const l = await newLeague()
  const [a, b] = [webApp(l.owner, l), webApp(l.owner, l)]
  await a.look(); await b.look()
  await a.goal(l.players[0], l.teams[0])
  await b.goal(l.players[1], l.teams[0]) // its screen says 0-0, so it sends 1 as the score
  assert.equal(await score(l.match), '2-0')
  await a.look()
  a.net.cutAfter = a.sent.length + 1
  await a.goal(l.players[0], l.teams[0])
  assert.equal(await score(l.match), '3-0')
  a.net.cutAfter = 0; a.net.online = true
  await a.outbox.flush()
  await a.look()
  await a.undo((await eventsOf(l.match)).at(-1))
  assert.equal(await score(l.match), '2-0')
  await consistent(l.match)
})

await claim('S2 counting inside the UPDATE loses a goal (first version); locking first does not', async () => {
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
  const good = await sql(`SELECT pg_get_functiondef('public.score_follows_events()'::regprocedure)`)
  await sql(good.replace(/PERFORM 1 FROM public.matches[^\n]*\n/, ''))
  const before = await race()
  await sql(good)
  assert.equal(before, '1-0')
  assert.equal(await race(), '2-0')
  return 'same two overlapping inserts: 1-0 without the lock, 2-0 with it'
})

await claim('S3 forty goals and undos at once from ten connections: no error, no deadlock, right score', async () => {
  const l = await newLeague()
  const db = range(10).map(() => phone(l.owner).db)
  const rows = range(40).map((i) => ({ id: id(), match_id: l.match, player_id: l.players[i % 4], team_id: l.teams[Math.floor((i % 4) / 2)], event_type: 'goal', period: 1 }))
  const added = await Promise.all(rows.map((row, i) => db[i % 10].from('match_events').insert(row)))
  const removed = await Promise.all(rows.slice(0, 15).map((row, i) => db[i % 10].from('match_events').delete().eq('id', row.id)))
  assert.deepEqual([...added, ...removed].filter((r) => r.error).map((r) => r.error), [])
  const m = await consistent(l.match)
  assert.equal(m.team1_score + m.team2_score, 25)
})

await claim('S4 a finished match stays finished and keeps its clock; correcting it by hand still works', async () => {
  const l = await newLeague()
  const [a, b] = [webApp(l.owner, l), webApp(l.owner, l)]
  await a.look(); await b.look()
  await a.goal(l.players[0], l.teams[0])
  b.net.online = false
  await b.start(Date.now())
  await b.clock({ timer_status: 'paused', timer_elapsed_seconds: 5, timer_started_at: null })
  assert.equal((await a.finish(l.teams[0])).error, null)
  b.net.online = true
  await b.outbox.flush()
  const m = await consistent(l.match)
  assert.deepEqual([m.status, m.timer_status, m.timer_elapsed_seconds], ['completed', 'stopped', 420])
  // The session page: a goal added to a finished match, then the result
  await ok(a.db.from('match_events').insert({ match_id: l.match, period: 1, player_id: l.players[2], team_id: l.teams[1], event_type: 'goal' }))
  await ok(a.db.from('match_events').insert({ match_id: l.match, period: 1, player_id: l.players[3], team_id: l.teams[1], event_type: 'goal' }))
  await ok(a.db.from('matches').update({ team1_score: 1, team2_score: 2, winner_team_id: l.teams[1] }).eq('id', l.match))
  assert.equal((await consistent(l.match)).winner_team_id, l.teams[1])
  // And a whole match with goals can be deleted
  await ok(a.db.from('matches').delete().eq('id', l.match))
  assert.deepEqual(await eventsOf(l.match), [])
})

await claim('S5 NOT solved by step 1: a late goal changes the score of a finished match, not its winner', async () => {
  const l = await newLeague()
  const [a, b] = [webApp(l.owner, l), webApp(l.owner, l)]
  await a.look(); await b.look()
  await a.goal(l.players[0], l.teams[0])
  b.net.online = false
  await b.goal(l.players[2], l.teams[1]); await b.goal(l.players[3], l.teams[1])
  await a.finish(l.teams[0])
  b.net.online = true
  await b.outbox.flush()
  const m = await matchRow(l.match)
  assert.deepEqual([await score(l.match), m.winner_team_id], ['1-2', l.teams[0]])
  return 'the old app\'s late goal can\'t be told from a correction by hand'
})

// ===== Steps 2 and 3: commands

await install('2-commands.sql')

await claim('C1 switched off: nothing changes, not even for an app that asks for a lease', async () => {
  const l = await newLeague()
  const [a, app] = [recorder(l.owner, l), webApp(l.owner, l)]
  assert.deepEqual(await a.acquire(), { status: 'off' })
  await app.look()
  await app.start(Date.now()); await app.goal(l.players[0], l.teams[0]); await app.swap(l.players[0], l.teams[0], l.players[2], l.teams[1])
  assert.equal((await app.finish(l.teams[0])).error, null)
  assert.equal((await consistent(l.match)).recorded_by, 'direct')
  assert.equal(app.outbox.rejected(), 0)
})

await claim('C2 two phones ask at the same moment: one records, the other is told who does', async () => {
  for (const _ of range(5)) {
    const l = await newLeague()
    await enable(l)
    const both = [recorder(l.owner, l), recorder(l.owner, l)]
    const answers = await together(l.match, () => both.map((r) => r.acquire()))
    assert.deepEqual(answers.map((x) => x.status).sort(), ['granted', 'held'])
    const [goal] = await both[answers.findIndex((x) => x.status === 'held')].send(both[answers.findIndex((x) => x.status === 'held')].make('clock_start'))
    assert.equal(goal.reason, 'no_lease')
  }
})

await claim('C3 one command delivered ten times at once counts once, and all ten get the same decision', async () => {
  const { l, a, p } = await underWay()
  const goal = a.make('goal', { playerId: p[0], assistId: p[1] })
  const answers = await together(l.match, () => range(10).map(() => a.send(goal)))
  const kinds = answers.map(([r]) => r.status).sort()
  assert.deepEqual(kinds, ['accepted', ...Array(9).fill('duplicate')])
  for (const [r] of answers) if (r.status === 'duplicate') assert.equal(r.original.effect.eventId, goal.commandId)
  assert.equal(await score(l.match), '1-0')
  assert.equal((await eventsOf(l.match)).length, 2)
})

await claim('C4 the answer is lost: the same command again is answered with the first decision', async () => {
  const { l, a, p } = await underWay()
  const goal = a.make('goal', { playerId: p[0] })
  const gate = new Session()
  await gate.run(`BEGIN; SELECT 1 FROM public.matches WHERE id = '${l.match}' FOR UPDATE`)
  const stop = new AbortController()
  const first = a.post([goal]).abortSignal(stop.signal).then((x) => x)
  await waitingForLock(1)
  stop.abort() // the phone gives up while the server is still at it
  assert.ok((await first).error)
  await gate.run('COMMIT'); gate.close()
  const [again] = await a.send(goal)
  assert.ok(['duplicate', 'accepted'].includes(again.status))
  assert.equal(await score(l.match), '1-0')
  const [third] = await a.send(goal)
  assert.equal(third.original.status, 'accepted')
  return `the second try was answered "${again.status}"`
})

await claim('C5 the same id with another content is refused and changes nothing', async () => {
  const { l, a, p } = await underWay()
  const goal = a.make('goal', { playerId: p[0] })
  await a.send(goal)
  const other = await a.send({ ...goal, payload: { playerId: p[2] } })
  assert.equal(other[0].reason, 'id_reused')
  // Only the order of the fields differs: the same command
  const [same] = await a.send(Object.fromEntries(Object.entries(goal).reverse()))
  assert.equal(same.status, 'duplicate')
  assert.equal(await score(l.match), '1-0')
})

await claim('C6 a recorder without signal goes on, also long after its lease ran out, if nobody took over', async () => {
  const { l, a, b, p } = await underWay()
  const kept = [a.make('goal', { playerId: p[0] }), a.make('card', { playerId: p[2], card: 'red', suspensionMinutes: 2 }), a.make('goal', { playerId: p[1] })]
  await sql(`UPDATE public.match_leases SET expires_at = now() - interval '20 minutes', seen_at = now() - interval '21 minutes' WHERE match_id = '${l.match}'`)
  const look = await b.acquire() // a second phone opens the match and does not take over
  assert.deepEqual([look.status, look.holder.expired, look.holder.sameAccount], ['held', true, true])
  const epoch = a.epoch
  assert.equal((await a.acquire()).epoch, epoch)
  assert.equal(states(await a.send(...kept)), 'accepted, accepted, accepted')
  assert.equal(await score(l.match), '2-0')
})

await claim('C7 after a takeover nothing the old phone kept is applied; a person can count each event once', async () => {
  const { l, a, b, p } = await underWay()
  const at = new Date(Date.now() - 50_000).toISOString()
  const kept = [a.make('goal', { playerId: p[0] }, { occurredAt: at, clock: { period: 1, elapsedSeconds: 50 } }), a.make('clock_pause'), a.make('goal', { playerId: p[1] })]
  assert.equal((await b.acquire(true, 'second phone')).status, 'granted')
  assert.equal((await b.one('goal', { playerId: p[2] })).status, 'accepted')
  const before = await matchRow(l.match)
  assert.equal(states(await a.send(...kept)), 'taken_over, taken_over, taken_over')
  assert.deepEqual(await matchRow(l.match), before)
  assert.equal((await a.acquire()).holder.label, 'second phone')
  assert.equal((await b.acquire()).toReview, 2) // the two goals; nobody has to decide about a pause

  const waiting = await ok(b.db.from('match_commands').select('*').eq('match_id', l.match).eq('reason', 'taken_over'))
  assert.equal(waiting.length, 3)
  const [old] = waiting.filter((x) => x.command_id === kept[0].commandId)
  const count = () => b.make('goal', { playerId: p[0], adopts: old.command_id }, { clock: old.body.clock })
  const list = [count(), count()]
  assert.equal(states(await b.send(...list)), 'accepted, counted_already')
  const event = (await eventsOf(l.match)).find((e) => e.id === list[0].commandId)
  assert.deepEqual([event.elapsed_seconds, Date.parse(event.created_at)], [50, Date.parse(at)])
  assert.equal((await b.acquire()).toReview, 1)
  assert.equal(await score(l.match), '1-1')
})

await claim('C8 takeover while the old recorder is sending: the list is applied before it, or not at all', async () => {
  const seen = new Set()
  for (const _ of range(12)) {
    const { l, a, b, p } = await underWay()
    const list = [a.make('goal', { playerId: p[0] }), a.make('goal', { playerId: p[1] })]
    const [results] = await together(l.match, () => (Math.random() < 0.5 ? [a.send(...list), b.acquire(true)] : [b.acquire(true), a.send(...list)]))
      .then((r) => r.filter(Array.isArray))
    const text = states(results)
    assert.ok(['accepted, accepted', 'taken_over, taken_over'].includes(text), text)
    assert.equal(await score(l.match), text.startsWith('acc') ? '2-0' : '0-0')
    seen.add(text)
  }
  return `seen: ${[...seen].join(' / ')}`
})

await claim('C9 a gap in the order holds everything after it; "lost" closes a gap for good', async () => {
  const { l, a, p } = await underWay()
  const [one, two, three] = [a.make('goal', { playerId: p[0] }), a.make('goal', { playerId: p[1] }), a.make('undo', {})]
  three.payload.target = two.commandId
  const held = await a.send(two, three)
  assert.equal(states(held), 'seq_gap, after_deferred')
  assert.equal(held[0].expectedSeq, one.seq)
  assert.equal(await score(l.match), '0-0')
  assert.equal(states(await a.send(one, two, three)), 'accepted, accepted, accepted')
  // Two requests of one phone that overtake each other
  const [four, five] = [a.make('goal', { playerId: p[0] }), a.make('goal', { playerId: p[1] })]
  const race = await together(l.match, () => [a.send(five), a.send(four)])
  assert.equal(race[1][0].status, 'accepted')
  if (race[0][0].status === 'deferred') assert.equal(states(await a.send(five)), 'accepted')
  // The phone lost one of its own records: it says so, and can go on
  const gone = a.make('goal', { playerId: p[0] })
  const next = a.make('goal', { playerId: p[1] })
  assert.equal(states(await a.send(next)), 'seq_gap')
  assert.equal(states(await a.send({ ...gone, commandId: id(), type: 'lost', payload: {} }, next)), 'accepted, accepted')
  assert.equal((await consistent(l.match)).team1_score, 4)
  // A phone whose counter went back
  assert.equal(states(await a.send(a.make('goal', { playerId: p[0] }, { seq: 1 }))), 'seq_reused')
})

await claim('C10 undo takes back what it names, whole, once, also after later events', async () => {
  const { l, a, p } = await underWay()
  const goal = a.make('goal', { playerId: p[0], assistId: p[1] })
  const own = a.make('own_goal', { playerId: p[0] })
  assert.equal(states(await a.send(goal, own, a.make('interception', { playerId: p[2] }))), 'accepted, accepted, accepted')
  assert.equal(await score(l.match), '1-1')
  // Twice at once: two taps, or a tap on each of two screens
  const undos = [a.make('undo', { target: goal.commandId }), a.make('undo', { target: goal.commandId })]
  const results = (await together(l.match, () => [a.send(...undos), a.send(...undos)])).flat()
  assert.ok(results.every((r) => ['accepted', 'duplicate'].includes(r.status)), JSON.stringify(results))
  assert.equal(await score(l.match), '0-1')
  assert.deepEqual((await eventsOf(l.match)).map((e) => e.event_type), ['own_goal', 'interception'])
  assert.equal((await a.one('undo', { target: id() })).reason, 'event_unknown')
  // An undo of something that was refused needs nobody's attention
  const no = a.make('goal', { playerId: p[4] })
  assert.equal(states(await a.send(no, a.make('undo', { target: no.commandId }))), 'player_not_playing, accepted')
  await consistent(l.match)
})

await claim('C11 swaps: a chain is undone from its end, and a swap from an old screen is refused', async () => {
  const { l, a, p, green, blue, yellow } = await underWay()
  const first = a.make('swap', { playerA: p[0], teamA: green, playerB: p[2], teamB: blue })
  const second = a.make('swap', { playerA: p[0], teamA: blue, playerB: p[4], teamB: yellow })
  assert.equal(states(await a.send(first, second)), 'accepted, accepted')
  assert.equal(states(await a.send(a.make('swap', { playerA: p[0], teamA: green, playerB: p[3], teamB: blue }))), 'swap_outdated')
  assert.equal((await a.one('undo', { target: first.commandId })).reason, 'later_swap')
  assert.equal(states(await a.send(a.make('undo', { target: second.commandId }), a.make('undo', { target: first.commandId }))), 'accepted, accepted')
  assert.deepEqual([await teamOf(p[0]), await teamOf(p[2]), await teamOf(p[4])], [[green], [blue], [yellow]])
  assert.deepEqual(await eventsOf(l.match), [])
})

await claim('C12 goal against end of match: the end counts only with the score the coach saw', async () => {
  const seen = {}
  for (const _ of range(10)) {
    const { l, a, b, p } = await underWay()
    await a.one('goal', { playerId: p[0] })
    const late = a.make('goal', { playerId: p[1] })
    // The second phone takes over and ends the match while the first one's goal is on its way
    const end = (async () => { await b.acquire(true); return b.send(b.make('finish', { team1Score: 1, team2Score: 0, nextMatchId: id() })) })()
    const [[goal], [done]] = await Promise.all([a.send(late), end])
    const m = await consistent(l.match)
    const text = `goal ${goal.reason ?? goal.status}, end ${done.reason ?? done.status}`
    assert.ok(['goal accepted, end score_differs', 'goal taken_over, end accepted'].includes(text), text)
    assert.equal(m.status === 'completed', done.status === 'accepted')
    seen[text] = (seen[text] ?? 0) + 1
    if (done.status === 'accepted') assert.equal((await b.one('goal', { playerId: p[0] })).reason, 'match_finished')
  }
  return JSON.stringify(seen)
})

await claim('C13 without signal: the end of a match and the start of the next one, sent together later', async () => {
  const { l, a, p } = await underWay()
  const nextMatchId = id()
  const list = [a.make('goal', { playerId: p[0] }), a.make('finish', { team1Score: 1, team2Score: 0, nextMatchId })]
  const next = recorder(l.owner, l, nextMatchId)
  Object.assign(next, { device: a.device, epoch: 1 })
  const more = [next.make('clock_start', {}, { deviceId: a.device }), next.make('goal', { playerId: p[4] }, { deviceId: a.device })]
  assert.equal(states(await a.send(...list)), 'accepted, accepted')
  assert.equal(states(await next.send(...more)), 'accepted, accepted')
  assert.equal(await score(nextMatchId), '0-1')
  // Ending again, with an answer that was lost, makes no third match
  assert.equal((await a.send(list[1]))[0].original.effect.nextMatchId, nextMatchId)
  assert.equal((await ok(admin.from('matches').select('id').eq('session_id', l.session))).length, 2)
})

await claim('C14 the clock recorded without signal is right afterwards; a wrong phone clock does little harm', async () => {
  const l = await newLeague()
  await enable(l)
  const a = recorder(l.owner, l)
  await a.acquire()
  const t = Date.now() - 600_000
  const at = (s) => ({ occurredAt: new Date(t + s * 1000).toISOString(), clock: { period: 1, elapsedSeconds: s } })
  const list = [a.make('clock_start', {}, at(0)), a.make('goal', { playerId: l.players[0] }, at(65)), a.make('clock_pause', {}, at(120)), a.make('clock_start', {}, at(300)), a.make('clock_pause', {}, at(420))]
  assert.equal(states(await a.send(...list)), 'accepted, accepted, accepted, accepted, accepted')
  assert.equal((await matchRow(l.match)).timer_elapsed_seconds, 240)
  assert.equal((await eventsOf(l.match))[0].elapsed_seconds, 65)
  // An hour fast: taken as now. An hour slow: taken as right after the last thing recorded.
  await a.one('clock_start', {}, { occurredAt: new Date(Date.now() + 3_600_000).toISOString() })
  const started = Date.parse((await matchRow(l.match)).timer_started_at)
  assert.ok(Math.abs(started - Date.now()) < 5000)
  await a.one('clock_pause', {}, { occurredAt: new Date(Date.now() - 3_600_000).toISOString() })
  assert.equal((await matchRow(l.match)).timer_elapsed_seconds, 240)
})

await claim('C15 a command that can never be saved is refused and does not hold up the ones after it', async () => {
  const { l, a, p } = await underWay()
  const results = await a.send(
    a.make('goal', { playerId: 'nobody' }), a.make('goal', { playerId: p[0] }, { clock: { period: 1, elapsedSeconds: -4 } }),
    a.make('card', { playerId: p[0], card: 'red', suspensionMinutes: 9 }), a.make('dance'),
    a.make('goal', { playerId: p[0] }, { occurredAt: 'yesterday-ish' }), a.make('goal', { playerId: p[0] }, { leaseEpoch: 'one' }), a.make('goal', { playerId: p[0], adopts: 'that one' }),
    a.make('goal', { playerId: p[0] }))
  assert.equal(states(results), `${'invalid, '.repeat(7)}accepted`)
  // Written for a newer database: kept on the phone, not refused
  const newer = a.make('goal', { playerId: p[0] }, { v: 2 })
  assert.equal(states(await a.send(newer, a.make('goal', { playerId: p[1] }))), 'unsupported_version, after_deferred')
  assert.equal(await score(l.match), '1-0')
})

await claim('C16 handing over on purpose: the next phone isn\'t asked, and the first one can simply come back', async () => {
  const { l, a, b, p } = await underWay()
  await ok(a.db.rpc('release_match_lease', { p_match_id: l.match, p_device_id: a.device }))
  assert.equal((await a.one('goal', { playerId: p[0] })).status, 'accepted') // nobody has taken it yet
  const epoch = a.epoch
  assert.deepEqual([(await b.acquire()).status, b.epoch], ['granted', epoch + 1])
  assert.equal((await a.one('goal', { playerId: p[0] })).reason, 'taken_over')
  await ok(a.db.rpc('release_match_lease', { p_match_id: l.match, p_device_id: a.device })) // the first phone's lease is gone: nothing to release
  assert.equal((await a.acquire()).status, 'held')
})

await claim('C17 two halves, extra time and a shoot-out leave the same columns as the app does today', async () => {
  const { l, a, p } = await underWay({ period_count: 1, penalties: true, extra_time_minutes: 5, goal_limit: null })
  const end = { team1Score: 1, team2Score: 1, nextMatchId: id() }
  assert.equal(states(await a.send(
    a.make('goal', { playerId: p[0] }), a.make('period_end'), a.make('goal', { playerId: p[0] }), a.make('period_start', { period: 1 }),
    a.make('period_start', { period: 3 }), a.make('goal', { playerId: p[2] }), a.make('finish', end), a.make('finish', { ...end, penalties1: 2, penalties2: 4 }),
  )), 'accepted, accepted, clock_not_running, period_over, accepted, accepted, needs_penalties, accepted')
  const m = await matchRow(l.match)
  // One length per period number, with 0 for the second half that a one-period match doesn't have (periodSecondsAtStart)
  assert.deepEqual([m.period, m.period_seconds.length, m.period_seconds[1]], [3, 3, 0])
  assert.deepEqual([m.is_draw, m.draw_resolved_by, m.winner_team_id, m.penalties_team1, m.penalties_team2], [true, 'penalties', l.teams[1], 2, 4])
  assert.deepEqual((await eventsOf(l.match)).map((e) => e.period), [1, 3])
})

// ===== Older app versions and commands on one match

await claim('M1 an older app writing into a match with commands: nothing gets in, and its phone keeps everything', async () => {
  const { l, a, p, green, blue } = await underWay()
  await a.one('goal', { playerId: p[0] })
  const app = webApp(l.owner, l)
  await app.look()
  const before = [await matchRow(l.match), await eventsOf(l.match), await teamOf(p[0])]
  assert.equal(await app.goal(p[2], blue), 'queued')
  assert.equal(await app.swap(p[0], green, p[2], blue), 'queued')
  assert.equal(await app.undo(app.screen.events[0]), 'queued')
  assert.deepEqual([...new Set(app.sent)], [503])
  assert.deepEqual([app.outbox.rejected(), app.outbox.pending().length], [0, 9])
  const direct = [
    app.db.from('matches').update({ team1_score: 7 }).eq('id', l.match), app.db.from('matches').update({ timer_status: 'paused' }).eq('id', l.match),
    app.db.from('matches').update({ recorded_by: 'direct' }).eq('id', l.match), app.db.from('match_events').delete().eq('match_id', l.match),
    app.db.from('match_events').update({ player_id: p[1] }).eq('match_id', l.match), app.db.from('team_players').update({ team_id: blue }).eq('player_id', p[0]),
    app.finish(green),
  ]
  for (const { status } of await Promise.all(direct)) assert.equal(status, 503)
  assert.deepEqual([await matchRow(l.match), await eventsOf(l.match), await teamOf(p[0])], before)
  // Deleting the match is still the owner's right; its commands then end as "match gone"
  await ok(app.db.from('matches').delete().eq('id', l.match))
  assert.equal((await a.one('goal', { playerId: p[0] })).reason, 'match_gone')
})

await claim('M2 an older app\'s goal arriving in the moment of the switch: a guard without a lock lets it in', async () => {
  const race = async () => {
    const l = await newLeague()
    await enable(l)
    const [app, two] = [webApp(l.owner, l), new Session()]
    await app.look()
    await two.run('BEGIN'); await two.as(l.owner.user)
    const answer = JSON.parse(await two.run(`SELECT public.acquire_match_lease('${l.match}', '${id()}', 'new', false)`))
    assert.equal(answer.status, 'granted')
    const goal = app.goal(l.players[0], l.teams[0])
    await waitingForLock(1)
    await two.run('COMMIT'); two.close()
    await goal
    return { events: (await eventsOf(l.match)).length, kept: app.outbox.pending().length, lost: app.outbox.rejected() }
  }
  const good = await sql(`SELECT pg_get_functiondef('match_sync.refuse_direct_write(uuid)'::regprocedure)`)
  await sql(good.replace(' FOR NO KEY UPDATE;', ';'))
  const before = await race()
  await sql(good)
  const after = await race()
  assert.equal(before.events, 1)
  assert.deepEqual(after, { events: 0, kept: 2, lost: 0 })
  return 'without the lock the goal was written into a match already recorded with commands; with it, it stays on the old phone'
})

await claim('M3 a match an older app is recording is not switched without asking', async () => {
  const l = await newLeague()
  const app = webApp(l.owner, l)
  await app.look(); await app.start(Date.now() - 60_000); await app.goal(l.players[0], l.teams[0])
  await enable(l)
  const a = recorder(l.owner, l)
  assert.deepEqual(await a.acquire(), { status: 'held', holder: { olderApp: true } })
  await app.look(); await app.goal(l.players[1], l.teams[0]) // still works
  assert.equal((await a.acquire(true)).status, 'granted')
  assert.equal((await a.one('undo', { target: (await eventsOf(l.match))[0].id })).status, 'accepted')
  assert.equal(await score(l.match), '1-0')
  // A goal the old app had sent before the switch, entered again from its queue under its own id
  const [known] = await eventsOf(l.match)
  assert.deepEqual((await a.one('goal', { playerId: l.players[1] }, { commandId: known.id })).effect, { none: true })
  assert.equal(await score(l.match), '1-0')
})

await claim('M4 an older app\'s swaps, goals and end of match while the recorder sends swaps: nothing gets in, no deadlock', async () => {
  const { l, a, p, green, blue } = await underWay()
  const old = phone(l.owner).db
  const errors = []
  const before = (await eventsOf(l.match)).length
  // At the same time the old app also tries goals and the end of the match
  const noise = Promise.all(range(30).map(async (i) => {
    const { error } = i % 5 ? await old.from('match_events').insert({ match_id: l.match, player_id: p[1], team_id: green, event_type: 'goal' }) : await webApp(l.owner, l).finish(green)
    if (error?.code !== 'PT503') errors.push(`old app: ${error?.code ?? 'got in'}`)
  }))
  for (const i of range(40)) {
    const [from, to] = i % 2 ? [blue, green] : [green, blue]
    const command = a.make('swap', { playerA: p[0], teamA: from, playerB: p[2], teamB: to })
    const [one, two] = await Promise.all([a.post([command]), old.from('team_players').update({ team_id: to }).eq('player_id', p[0]).eq('team_id', from)])
    if (one.error) { errors.push(one.error.code); assert.equal((await a.send(command))[0].status, 'accepted') }
    if (two.error) assert.ok(['PT503', '40P01'].includes(two.error.code), two.error.code)
    if (two.error?.code === '40P01') errors.push('old app 40P01')
  }
  assert.deepEqual([await teamOf(p[0]), await teamOf(p[2])], [[green], [blue]]) // there and back
  await noise
  assert.deepEqual(errors, [], 'no deadlock, nothing got in')
  assert.equal((await eventsOf(l.match)).length, before + 80) // the recorder's swaps, two rows each
  assert.equal((await consistent(l.match)).status, 'active')
})

await claim('M5 back to the old way in the middle of a match, and on again: nothing is applied twice or late', async () => {
  const { l, a, p, green } = await underWay()
  await a.one('goal', { playerId: p[0] })
  const kept = a.make('goal', { playerId: p[1] })
  await sql(`SELECT match_sync.switch_off('${l.league}')`)
  assert.equal(states(await a.send(kept)), 'not_enabled')
  assert.equal(await a.acquire().then((x) => x.status), 'off')
  const app = webApp(l.owner, l)
  await app.look()
  assert.equal(await app.goal(p[1], green), 'sent')
  assert.equal(await score(l.match), '2-0')
  await enable(l)
  const epoch = a.epoch
  assert.equal((await a.acquire(true)).epoch, epoch + 1)
  assert.equal(states(await a.send(kept)), 'taken_over')
  assert.equal(await score(l.match), '2-0')
})

await claim('M6 in one session an older and a newer app can take turns, match by match', async () => {
  const l = await newLeague()
  await enable(l)
  const app = webApp(l.owner, l)
  await app.look(); await app.start(Date.now() - 60_000); await app.goal(l.players[0], l.teams[0])
  const { data: second } = await app.finish(l.teams[0])
  assert.equal((await matchRow(second)).recorded_by, 'direct')
  const a = recorder(l.owner, l, second)
  assert.equal((await a.acquire()).status, 'granted')
  const third = id()
  assert.equal(states(await a.send(a.make('clock_start'), a.make('goal', { playerId: l.players[0] }), a.make('finish', { team1Score: 1, team2Score: 0, nextMatchId: third }))), 'accepted, accepted, accepted')
  const on3 = webApp(l.owner, { ...l, match: third })
  await on3.look()
  assert.equal(await on3.goal(l.players[0], l.teams[0]), 'queued')
  // After switching back, the open match is free for the older app; the finished one stays closed to what old phones kept
  await sql(`SELECT match_sync.switch_off('${l.league}')`)
  await on3.outbox.flush()
  assert.equal(await score(third), '1-0')
  assert.equal((await app.db.from('match_events').insert({ match_id: second, player_id: l.players[0], team_id: l.teams[0], event_type: 'goal' })).error.code, 'PT503')
})

// ===== Who may do what, with real logins

await claim('P1 visitors, other coaches and the superadmin can neither record nor read the history', async () => {
  const { l, a, p } = await underWay()
  const goal = () => a.make('goal', { playerId: p[0] }, { seq: 99 })
  const other = await newAccount('other', {})
  const boss = await newAccount('boss', { role: 'superadmin' })
  for (const who of [recorder(other, l), recorder(boss, l)]) {
    const real = (await ok(who.post([goal()]))).results
    assert.equal(states(real), 'not_allowed')
    const none = (await ok(who.post([{ ...goal(), matchId: id() }]))).results
    assert.equal(states(none), 'not_allowed') // the same answer, so it says nothing about what exists
    assert.deepEqual(await who.acquire(true), { status: 'refused', reason: 'not_allowed' })
    for (const table of ['match_commands', 'match_leases']) assert.deepEqual(await ok(who.db.from(table).select('*')), [])
  }
  const nobody = visitor()
  for (const call of [nobody.rpc('apply_match_commands', { p_commands: [goal()] }), nobody.rpc('acquire_match_lease', { p_match_id: l.match, p_device_id: id(), p_device_label: 'x' }), nobody.from('match_commands').select('*'), nobody.from('match_leases').select('*')]) {
    assert.ok((await call).error)
  }
  // A coach's own league in the command, somebody else's match
  const own = await newLeague()
  assert.equal(states((await ok(recorder(own.owner, own).post([{ ...goal(), leagueId: own.league }]))).results), 'not_allowed')
})

await claim('P2 even the owner cannot write the history, the lease or the switch by hand, or call the inside functions', async () => {
  const { l, a } = await underWay()
  const tries = [
    a.db.from('match_commands').insert({ match_id: l.match, command_id: id() }), a.db.from('match_commands').delete().eq('match_id', l.match),
    a.db.from('match_leases').update({ epoch: 99 }).eq('match_id', l.match), a.db.from('match_sync_leagues').insert({ league_id: l.league }),
    a.db.from('match_sync_leagues').select('*'), a.db.schema('match_sync').rpc('apply_one', {}), a.db.schema('match_sync').rpc('switch_off', { p_league_id: l.league }),
  ]
  for (const answer of await Promise.all(tries)) assert.ok(answer.error, 'must be refused')
  const l2 = await newLeague()
  const { error } = await phone(l2.owner).db.from('matches').insert({ session_id: l2.session, match_number: 2, period: 1, team1_id: l2.teams[0], team2_id: l2.teams[1], recorded_by: 'commands' })
  assert.match(error.message, /recorded_by/)
})

await claim('P3 a referee who isn\'t the owner records his match only, writes no table, and loses it at once when revoked', async () => {
  const { l, a, p } = await underWay()
  const referee = await newAccount('referee')
  const other = await newLeague()
  const member = await ok(a.db.from('league_members').insert({ league_id: l.league, user_id: referee.user, match_id: l.match }).select().single())
  const r = recorder(referee, l)
  assert.deepEqual((await r.acquire()).holder.sameAccount, false)
  assert.equal((await r.acquire(true)).status, 'granted')
  assert.equal((await r.one('goal', { playerId: p[0] })).status, 'accepted')
  assert.equal((await recorder(referee, l, other.match).acquire(true)).reason, 'not_allowed')
  assert.ok((await r.db.from('match_events').insert({ match_id: l.match, player_id: p[0], team_id: l.teams[0], event_type: 'goal' })).error)
  assert.deepEqual(await ok(r.db.from('players').update({ name: 'x' }).eq('id', p[0]).select()), [])
  assert.ok((await r.db.from('league_members').insert({ league_id: l.league, user_id: referee.user })).error)
  // Revoked while he has no signal: what he kept is not applied, not refused for good and not stored
  const kept = r.make('goal', { playerId: p[1] })
  await ok(a.db.from('league_members').update({ revoked_at: new Date().toISOString() }).eq('id', member.id))
  const [answer] = await r.send(kept)
  assert.deepEqual([answer.status, answer.reason], ['deferred', 'not_allowed'])
  assert.deepEqual(await ok(r.db.from('match_commands').select('*')), [])
  assert.equal(await score(l.match), '1-0')
  // Given back: the same command goes through
  await ok(a.db.from('league_members').update({ revoked_at: null, expires_at: new Date(Date.now() + 60_000).toISOString() }).eq('id', member.id))
  assert.equal(states(await r.send(kept)), 'accepted')
  await ok(a.db.from('league_members').update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq('id', member.id))
  assert.equal((await r.one('goal', { playerId: p[1] })).reason, 'not_allowed')
})

await claim('P4 a disabled account: its commands wait and go through when it is enabled again', async () => {
  const { l, a, p } = await underWay()
  const goal = a.make('goal', { playerId: p[0] })
  await ok(admin.from('admin_profiles').update({ is_disabled: true }).eq('user_id', l.owner.user))
  const [answer] = await a.send(goal)
  assert.deepEqual([answer.status, answer.reason], ['deferred', 'not_allowed'])
  await ok(admin.from('admin_profiles').update({ is_disabled: false }).eq('user_id', l.owner.user))
  assert.equal(states(await a.send(goal)), 'accepted')
  // A feature switched off is a decision: refused
  await ok(admin.from('admin_profiles').update({ features: [] }).eq('user_id', l.owner.user))
  assert.equal((await a.one('card', { playerId: p[0], card: 'yellow' })).reason, 'feature_off')
})

// ===== The rules in SQL are the rules of the app

await claim('R1 the result and the next match are the same in SQL and in src/utils/matchRotation.ts', async () => {
  const { decideResult, drawGoesToPenalties, resolveMatch } = await import('../../../../src/utils/matchRotation.ts')
  const l = await newLeague()
  const session = await ok(admin.from('sessions').select('*').eq('id', l.session).single())
  const base = await matchRow(l.match)
  const teams = range(6).map(() => id())
  const cases = []
  for (const penalties of [true, false]) for (const draw_rule of ['stay', 'draw']) for (const match_number of [1, 2]) for (const period of [1, 2, 3, 4, 5])
    for (const [s1, s2] of [[1, 0], [0, 2], [1, 1]]) for (const kicks of [null, [3, 2], [1, 4]]) for (const waiting of range(5)) {
      const queue = teams.slice(2, 2 + waiting)
      cases.push({ m: { ...base, match_number, period, team1_score: s1, team2_score: s2, team1_id: teams[0], team2_id: teams[1], queue, waiting_team_id: queue[0] ?? null }, s: { ...session, penalties, draw_rule }, kicks })
    }
  const answers = JSON.parse(await sql(`SELECT jsonb_agg(jsonb_build_object('d', to_jsonb(d), 'n', to_jsonb(n)) ORDER BY i)
    FROM jsonb_array_elements($j$${JSON.stringify(cases)}$j$) WITH ORDINALITY x(c, i),
    LATERAL match_sync.decide_match(jsonb_populate_record(NULL::public.matches, c -> 'm'), jsonb_populate_record(NULL::public.sessions, c -> 's'), (c -> 'kicks' ->> 0)::int, (c -> 'kicks' ->> 1)::int) d,
    LATERAL match_sync.next_match_after(jsonb_populate_record(NULL::public.matches, c -> 'm'), d.winner) n`))
  cases.forEach(({ m, s, kicks }, i) => {
    // What MatchTrackerPage does when the coach ends the match
    let result = decideResult(m, s)
    const shootOut = result.is_draw && !result.winner_team_id && drawGoesToPenalties(s, m.match_number)
    const { d, n } = answers[i]
    assert.equal(d.needs_penalties, shootOut && !kicks)
    if (d.needs_penalties) return
    if (shootOut) result = { is_draw: true, draw_resolved_by: 'penalties', winner_team_id: kicks[0] > kicks[1] ? m.team1_id : m.team2_id }
    else if (!result.is_draw && m.period >= 3) result = { ...result, draw_resolved_by: 'extra_time' }
    assert.deepEqual([d.is_draw, d.winner, d.resolved_by], [result.is_draw, result.winner_team_id, result.draw_resolved_by])
    const next = resolveMatch({ ...m, ...result })
    assert.deepEqual([n.team1, n.team2, n.waiting], [next.team1Id, next.team2Id, next.queue])
  })
  return `${cases.length} cases`
})

// ===== What a visitor's page hears, and how long a command takes

await claim('L1 a visitor\'s page hears of every command through `matches` alone, with a rising number', async () => {
  const { l, a, p } = await underWay()
  const seen = []
  const page = visitor()
  await new Promise((done, fail) => {
    setTimeout(() => fail(new Error('no realtime')), 15_000).unref()
    page.channel('live', { config: { postgres_changes_options: { wait: true } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: `session_id=eq.${l.session}` }, (x) => seen.push(x.new))
      .subscribe((status) => { if (status === 'SUBSCRIBED') done() })
  })
  const goal = a.make('goal', { playerId: p[0], assistId: p[1] })
  const card = a.make('card', { playerId: p[0], card: 'yellow' })
  const start = (await matchRow(l.match)).state_version
  const late = []
  for (const c of [goal, card, a.make('undo', { target: card.commandId })]) {
    const t = performance.now()
    const [{ status, stateVersion }] = await a.send(c)
    assert.equal(status, 'accepted')
    while (!seen.some((m) => m.state_version >= stateVersion)) {
      if (performance.now() - t > 20_000) throw new Error(`no message after 20 s for ${c.type} (version ${stateVersion}); heard ${seen.map((m) => m.state_version)}`)
      await sleep(20)
    }
    late.push(Math.round(performance.now() - t))
  }
  await page.removeAllChannels()
  const versions = seen.map((m) => m.state_version).filter((v) => v > start)
  assert.deepEqual(versions, versions.toSorted((x, y) => x - y))
  return `goal with assist, card, undo of the card; heard after ${late.join(', ')} ms; versions ${versions.join(', ')} of ${start + 1} to ${(await matchRow(l.match)).state_version}`
})

await claim('L2 time for one command and for a list of 50', async () => {
  const { l, a, p } = await underWay()
  const times = []
  for (const i of range(40)) { const c = a.make('goal', { playerId: p[i % 2] }); const t = performance.now(); await a.send(c); times.push(performance.now() - t) }
  times.sort((x, y) => x - y)
  const list = range(50).map((i) => a.make('goal', { playerId: p[i % 2] }))
  const t = performance.now()
  assert.ok((await a.send(...list)).every((r) => r.status === 'accepted'))
  const batch = performance.now() - t
  assert.ok((await a.post([...list, list[0]])).error, '51 are too many')
  await consistent(l.match)
  return `one: ${times[20].toFixed(0)} ms in the middle, ${times[37].toFixed(0)} ms for the slow ones; fifty in one request: ${batch.toFixed(0)} ms (this computer, no network)`
})

await install('2-rollback.sql')
await install('1-rollback.sql')
await claim('Z1 both rollbacks run and leave the tables as they were', async () => {
  assert.equal(await sql(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'matches' AND column_name IN ('state_version', 'recorded_by')`), '0')
  const l = await newLeague()
  const app = webApp(l.owner, l)
  await app.look(); await app.goal(l.players[0], l.teams[0])
  assert.equal(await score(l.match), '1-0')
})
finish()
