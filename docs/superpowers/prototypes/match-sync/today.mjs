// PROTOTYPE, NOT DEPLOYED. How two phones disturb each other with the app and database of today.
// Each claim describes a failure: "held" means the failure was seen. Run on a fresh stack
// (stack.mjs up), before any of the .sql files here is installed:
//   node docs/superpowers/prototypes/match-sync/today.mjs
// With ANYWAY=1 it also runs with them installed, to see which failures an old app still has then.
import assert from 'node:assert/strict'
import { claim, closeAll, eventsOf, finish, matchRow, newLeague, ok, score, sleep, sql, teamOf, visitor, webApp } from './lib.mjs'

if (await sql(`SELECT count(*) FROM information_schema.columns WHERE table_name = 'matches' AND column_name = 'state_version'`) !== '0' && !process.env.ANYWAY) {
  closeAll()
  throw new Error('The prototype is installed here: this needs the database as it is today')
}
// Two phones of the same coach with the match open at 0-0
const twoPhones = async () => {
  const l = await newLeague()
  const [a, b] = [webApp(l.owner, l), webApp(l.owner, l)]
  await a.look(); await a.start(Date.now() - 120_000); await a.look(); await b.look()
  return { l, a, b, green: l.teams[0], blue: l.teams[1], yellow: l.teams[2], p: l.players }
}

await claim('T1 two goals from two phones count as one (absolute scores)', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green)
  await b.goal(p[1], green)
  assert.equal((await eventsOf(l.match)).length, 2)
  assert.equal(await score(l.match), '1-0')
  await b.reload()
  assert.equal(await score(l.match), '2-0')
  return 'two goals on the timeline, score 1-0; the next reload of a match screen puts it right (2-0), as long as it gets through and the match is not over'
})

await claim('T2 a match ended in that moment keeps the wrong score for good', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green)
  b.net.online = false
  await b.goal(p[1], green)
  assert.equal((await a.finish(green)).error, null)
  b.net.online = true
  assert.equal(await b.outbox.flush(), true)
  await b.reload()
  const m = await matchRow(l.match)
  assert.equal((await eventsOf(l.match)).length, 2)
  assert.deepEqual([m.status, await score(l.match)], ['completed', '1-0'])
  return 'the late goal was taken by a finished match: 2 goals on the timeline, result 1-0, and the repair skips finished matches'
})

await claim('T3 a late goal can contradict the recorded winner', async () => {
  const { l, a, b, green, blue, p } = await twoPhones()
  b.net.online = false
  await b.goal(p[2], blue)
  await b.goal(p[3], blue)
  await a.goal(p[0], green)
  assert.equal((await a.finish(green)).error, null)
  b.net.online = true
  await b.outbox.flush()
  const m = await matchRow(l.match)
  assert.deepEqual([await score(l.match), m.winner_team_id === green], ['1-2', true])
  return 'final score 1-2, recorded winner: the team with 1'
})

await claim('T4 a late "start" from another phone brings a finished match back to life', async () => {
  const { l, a, b, green, p } = await twoPhones()
  await a.goal(p[0], green)
  await a.clock({ timer_status: 'paused', timer_elapsed_seconds: 130, timer_started_at: null })
  await b.look()
  b.net.online = false
  await b.start(Date.now())
  assert.equal((await a.finish(green)).error, null)
  b.net.online = true
  await b.outbox.flush()
  const m = await matchRow(l.match)
  assert.deepEqual([m.status, m.timer_status, m.winner_team_id === green], ['active', 'running', true])
  const open = await ok(a.db.from('matches').select('match_number').eq('session_id', l.session).neq('status', 'completed'))
  assert.equal(open.length, 2)
  return 'status active, clock running, winner set, and two matches of the session are open'
})

await claim('T5 a late "pause" from another phone turns the match clock back', async () => {
  const { l, a, b } = await twoPhones()
  b.net.online = false
  await b.clock({ timer_status: 'paused', timer_elapsed_seconds: 120, timer_started_at: null })
  await a.clock({ timer_status: 'paused', timer_elapsed_seconds: 300, timer_started_at: null })
  await a.start(Date.now())
  b.net.online = true
  await b.outbox.flush()
  const m = await matchRow(l.match)
  assert.deepEqual([m.timer_status, m.timer_elapsed_seconds], ['paused', 120])
  return 'clock stopped at 2:00 although the match had passed 5:00'
})

await claim('T6 two swaps of the same player leave the teams uneven', async () => {
  const { l, a, b, green, blue, yellow, p } = await twoPhones()
  await a.swap(p[0], green, p[2], blue)
  // The player who moved already comes second: the first one of this swap has moved by then (#89 notices
  // a swap whose first player is gone, and sends nothing more of it)
  await b.swap(p[4], yellow, p[2], blue)
  const size = async (team) => (await ok(a.db.from('team_players').select('player_id').eq('team_id', team))).length
  const sizes = [await size(green), await size(blue), await size(yellow)]
  assert.notDeepEqual(sizes, [2, 2, 2])
  return `players per team: ${sizes.join(', ')} instead of 2, 2, 2; ${(await eventsOf(l.match)).length / 2} swaps on the timeline; the player in both is in ${(await teamOf(p[2]))[0] === green ? 'green' : 'another team'}`
})

await claim('T7 an action cut in half stays half done until that phone is back', async () => {
  const { l, a, green, p } = await twoPhones()
  a.net.cutAfter = a.sent.length + 1 // the goal gets through, its score doesn't
  await a.goal(p[0], green)
  const seen = [(await eventsOf(l.match)).length, await score(l.match)]
  assert.deepEqual(seen, [1, '0-0'])
  return 'the goal is on the timeline, the score is still 0-0; every visitor sees that'
})

await claim('T8 ending the match on one phone does not know about goals waiting on the other', async () => {
  const { a, b, green, blue, p } = await twoPhones()
  await b.goal(p[2], blue)
  await a.look()
  b.net.online = false
  await b.goal(p[0], green); await b.goal(p[0], green)
  const { error } = await a.finish(blue)
  assert.equal(error, null)
  return 'saved as a 0-1 win for blue while the other phone holds two goals for green'
})

await claim('T9 both phones end the match: the second result is dropped and the phone is not told', async () => {
  const { l, a, b, green, blue } = await twoPhones()
  // Level, and the two coaches counted the shoot-out differently
  const kicks = (one, two) => ({ p_is_draw: true, p_draw_resolved_by: 'penalties', p_penalties_team1: one, p_penalties_team2: two })
  const first = await a.finish(green, kicks(3, 2))
  const second = await b.finish(blue, kicks(2, 3))
  assert.equal(second.error, null)
  assert.equal(first.data, second.data)
  assert.equal((await matchRow(l.match)).winner_team_id, green)
  return 'the second phone gets an ordinary success answer and shows its own result'
})

await claim('T10 two phones can each set up the next match with the same number', async () => {
  const { l, a, b, green, blue } = await twoPhones()
  const add = (app) => app.db.from('matches').insert({ session_id: l.session, match_number: 2, period: 1, team1_id: green, team2_id: blue, queue: [], status: 'pending' })
  const [x, y] = await Promise.all([add(a), add(b)])
  assert.deepEqual([x.error, y.error], [null, null])
  return 'nothing in the database keeps a match number unique within its session ("Start next match" on the session page)'
})

await claim('T11 the public live page is not told when a card is taken back', async () => {
  const { l, a, green, p } = await twoPhones()
  const heard = []
  const page = visitor()
  const on = (table, filter) => ({ event: '*', schema: 'public', table, filter })
  await new Promise((done) => {
    // What LiveSessionPage listens to
    page.channel('live', { config: { postgres_changes_options: { wait: true } } })
      .on('postgres_changes', on('matches', `session_id=eq.${l.session}`), (x) => heard.push(`matches ${x.eventType}`))
      .on('postgres_changes', on('match_events', `match_id=eq.${l.match}`), (x) => heard.push(`match_events ${x.eventType}`))
      .subscribe((status) => { if (status === 'SUBSCRIBED') done() })
  })
  const hears = async (action) => { heard.length = 0; await action(); await sleep(2000); return heard.join(' + ') || 'nothing' }
  for (let i = 0; i < 20 && !heard.length; i++) { await a.start(Date.now()); await sleep(700) }
  const goal = await hears(() => a.goal(p[0], green))
  const card = await hears(() => a.card(p[0], green))
  const undone = await hears(() => a.undo(a.screen.events.at(-1)))
  await page.removeAllChannels()
  assert.equal((await eventsOf(l.match)).length, 1)
  assert.equal(undone, 'nothing')
  return `goal: ${goal}; card: ${card}; undo of the card: ${undone}`
})

finish()
