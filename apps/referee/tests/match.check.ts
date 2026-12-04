import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { lastUndoable, refusal, replay } from '../src/domain/match.ts'
import type { Action } from '../src/domain/types.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import { FakeTime, goal, openMatch, openSql, ownGoal, PAUSE, SETUP, START, swap, undo } from './helpers.ts'

/** A match that has started, on a database of its own. */
function started() {
  const sql = openSql()
  const time = new FakeTime()
  const match = openMatch(sql, time)
  assert.equal(match.record(START), null)
  const last = () => lastUndoable(match.getState())?.commandId ?? 'none'
  return { sql, time, match, last, commands: () => new SqlCommandLog(sql).read('a1', 'm1') }
}

describe('score', () => {
  it('is the goals that count, for the team they count for', () => {
    const { match } = started()
    match.record(goal('g1', 'g2'))
    match.record(goal('b1'))
    match.record(ownGoal('b2'))
    assert.deepEqual(match.getState().score, { green: 2, blue: 1 })
  })

  it('does not move with a player who is swapped afterwards', () => {
    const { match } = started()
    match.record(goal('g1'))
    match.record(swap('g1', 'green', 'b1', 'blue'))
    match.record(goal('g1', undefined, 'blue'))
    assert.deepEqual(match.getState().score, { green: 1, blue: 1 })
    match.record(ownGoal('g1', 'blue'))
    assert.deepEqual(match.getState().score, { green: 2, blue: 1 })
  })

  it('is the same when the commands are replayed, twice over or with a repeat in between', () => {
    const { match, commands, last } = started()
    match.record(goal('g1', 'g2'))
    match.record(goal('b1'))
    match.record(undo(last()))
    match.record(swap('g2', 'green', 'y1', 'yellow'))
    const all = commands()
    assert.deepEqual(replay(SETUP, all), match.getState())
    assert.deepEqual(replay(SETUP, [...all, ...all]), match.getState())
    assert.deepEqual(replay(SETUP, all.flatMap((command) => [command, command])), match.getState())
  })
})

it('counts a goal for the team at the tap, also when the swap before it was refused', () => {
  const { match, commands } = started()
  match.record(swap('y1', 'yellow', 'b1', 'blue'))
  match.record(goal('y1', undefined, 'blue'))
  assert.deepEqual(replay(SETUP, commands().filter((command) => command.type !== 'swap')).score, { green: 0, blue: 1 })
})

it('does not care about the numbers of the commands, only about their order', () => {
  const { match, commands } = started()
  match.record(goal('g1'))
  match.record(goal('b1'))
  assert.deepEqual(replay(SETUP, commands().map((command) => ({ ...command, seq: 7 }))).score, match.getState().score)
})

describe('undo', () => {
  it('takes a goal back together with its assist', () => {
    const { match, last } = started()
    match.record(goal('g1', 'g2'))
    assert.equal(match.record(undo(last())), null)
    const { score, events } = match.getState()
    assert.deepEqual(score, { green: 0, blue: 0 })
    assert.deepEqual(events.filter((event) => !event.undone), [])
    assert.equal(lastUndoable(match.getState()), null)
  })

  it('takes back the last event first, then the one before it', () => {
    const { match, last } = started()
    match.record(goal('g1'))
    const first = last()
    match.record(goal('b1'))
    assert.equal(match.record(undo(first)), 'nothing_to_undo')
    match.record(undo(last()))
    assert.equal(last(), first)
    match.record(undo(first))
    assert.deepEqual(match.getState().score, { green: 0, blue: 0 })
  })

  it('does not take back a second event when Yes is tapped twice', () => {
    const { match, last } = started()
    match.record(goal('g1'))
    match.record(goal('g2'))
    const confirmed = undo(last())
    assert.equal(match.record(confirmed), null)
    assert.equal(match.record(confirmed), 'nothing_to_undo')
    assert.equal(match.getState().score.green, 1)
  })

  it('moves swapped players back', () => {
    const { match, last } = started()
    match.record(swap('g1', 'green', 'b1', 'blue'))
    assert.equal(match.getState().lineup.g1, 'blue')
    match.record(undo(last()))
    assert.deepEqual(match.getState().lineup, SETUP.lineup)
  })

  it('of an earlier event, which the server allows, leaves the goals since then where they counted', () => {
    const { match, commands } = started()
    match.record(swap('g1', 'green', 'b1', 'blue'))
    match.record(goal('g1', undefined, 'blue'))
    const [, first] = commands()
    const [last] = commands().slice(-1)
    assert.ok(first && last)
    const state = replay(SETUP, [...commands(), { ...last, ...undo(first.commandId), commandId: 'x', seq: 4 }])
    assert.deepEqual(state.score, { green: 0, blue: 1 })
    assert.deepEqual(state.lineup, SETUP.lineup)
  })

  it('of a swap waits for the later swap of the same player', () => {
    const { match, commands } = started()
    match.record(swap('g1', 'green', 'b1', 'blue'))
    match.record(swap('g1', 'blue', 'y1', 'yellow'))
    const [, first] = commands()
    assert.ok(first)
    assert.deepEqual(replay(SETUP, [...commands(), { ...first, ...undo(first.commandId), commandId: 'x', seq: 4 }]), match.getState())
  })

  it('never touches the clock', () => {
    const { match, time } = started()
    time.pass(30)
    match.record(PAUSE)
    assert.equal(lastUndoable(match.getState()), null)
  })

  it('of a command that is not there changes nothing', () => {
    const { match, commands } = started()
    match.record(goal('g1'))
    const [first] = commands()
    assert.ok(first)
    const orphan = { ...first, ...undo('refused-by-the-server'), commandId: 'x', seq: 9 }
    assert.deepEqual(replay(SETUP, [...commands(), orphan]), match.getState())
  })
})

describe('what can be recorded', () => {
  it('turns down an action that makes no sense, and saves nothing', () => {
    const { match, commands } = started()
    const before = commands().length
    const cases: [Action, string][] = [
      [START, 'already_running'],
      [goal('y1'), 'player_not_playing'],
      [goal('nobody'), 'player_not_playing'],
      [goal('g1', undefined, 'blue'), 'player_not_playing'],
      [ownGoal('g1', 'blue'), 'player_not_playing'],
      [goal('g1', 'g1'), 'assist_not_possible'],
      [goal('g1', 'b1'), 'assist_not_possible'],
      [swap('g1', 'green', 'g2', 'green'), 'swap_outdated'],
      [swap('g1', 'blue', 'b1', 'blue'), 'swap_outdated'],
      [undo('nothing'), 'nothing_to_undo'],
    ]
    for (const [action, reason] of cases) assert.equal(match.record(action), reason)
    assert.equal(commands().length, before)
  })

  it('takes goals and cards only once the clock has started, and also while it is paused', () => {
    const match = openMatch(openSql(), new FakeTime())
    const card: Action = { type: 'card', payload: { playerId: 'g1', teamId: 'green', card: 'red', suspensionMinutes: 2 } }
    assert.equal(match.record(goal('g1')), 'clock_not_running')
    assert.equal(match.record(card), 'clock_not_running')
    assert.equal(match.record(PAUSE), 'clock_not_running')
    match.record(START)
    match.record(PAUSE)
    assert.equal(match.record(goal('g1')), null)
    assert.equal(match.record(card), null)
  })

  it('leaves cards and swaps to leagues that have them', () => {
    const { match } = started()
    const setup = { ...SETUP, features: { cards: false, swaps: false } }
    const card: Action = { type: 'card', payload: { playerId: 'g1', teamId: 'green', card: 'yellow' } }
    assert.equal(refusal(setup, match.getState(), card), 'feature_off')
    assert.equal(refusal(setup, match.getState(), swap('g1', 'green', 'b1', 'blue')), 'feature_off')
  })

  it('records one goal for a double tap, at the time of the first tap', () => {
    const { match, time, commands } = started()
    time.pass(61)
    const tapped = match.moment()
    time.pass(9)
    match.record(goal('g1'), tapped)
    match.record(goal('g1'), tapped)
    assert.equal(match.getState().score.green, 1)
    assert.deepEqual(commands().map((command) => [command.type, command.seq, command.clock.elapsedSeconds]),
      [['clock_start', 1, 0], ['goal', 2, 61]])
  })
})
