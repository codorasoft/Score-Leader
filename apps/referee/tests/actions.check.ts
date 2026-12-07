import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cardAction, goalAction, ownGoalAction, swapAction } from '../src/domain/actions.ts'
import { lastUndoable } from '../src/domain/match.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import { FakeTime, goal, openMatch, openSql, ownGoal, PAUSE, SETUP, START, swap, undo } from './helpers.ts'

function open() {
  const sql = openSql()
  const time = new FakeTime()
  const match = openMatch(sql, time)
  return { sql, time, match }
}

describe('ownGoalAction', () => {
  it('counts for the other team: a green player scores 1 for blue and 0 for green', () => {
    const { match } = open()
    match.record(START)
    const action = ownGoalAction(match.getState(), 'g1')
    assert.deepEqual(action, ownGoal('g1', 'green'))
    assert.equal(match.record(action!), null)
    assert.deepEqual(match.getState().score, { green: 0, blue: 1 })
  })

  it('keeps the team at the tap: after a swap to blue his own goal counts for green', () => {
    const { match } = open()
    match.record(START)
    match.record(swap('g1', 'green', 'b1', 'blue'))
    const action = ownGoalAction(match.getState(), 'g1')
    assert.deepEqual(action, ownGoal('g1', 'blue'))
    assert.equal(match.record(action!), null)
    assert.deepEqual(match.getState().score, { green: 1, blue: 0 })
  })

  it('gives a waiting player his own team, and the recorder refuses it and saves nothing', () => {
    const { sql, match } = open()
    match.record(START)
    const before = new SqlCommandLog(sql).read('a1', 'm1').length
    const action = ownGoalAction(match.getState(), 'y1')
    assert.deepEqual(action, ownGoal('y1', 'yellow'))
    assert.equal(match.record(action!), 'player_not_playing')
    assert.equal(new SqlCommandLog(sql).read('a1', 'm1').length, before)
  })

  it('gives nothing for a player who is in no team', () => {
    const { match } = open()
    assert.equal(ownGoalAction(match.getState(), 'nobody'), null)
  })

  it('is refused before Start and recorded while paused', () => {
    const { match, time } = open()
    assert.equal(match.record(ownGoalAction(match.getState(), 'g1')!), 'clock_not_running')
    match.record(START)
    time.pass(30)
    match.record(PAUSE)
    assert.equal(match.record(ownGoalAction(match.getState(), 'g1')!), null)
    assert.deepEqual(match.getState().score, { green: 0, blue: 1 })
  })

  it('is one own goal when the same moment is recorded twice', () => {
    const { match } = open()
    match.record(START)
    const moment = match.moment()
    const action = ownGoalAction(match.getState(), 'g1')!
    match.record(action, moment)
    match.record(action, moment)
    assert.deepEqual(match.getState().score, { green: 0, blue: 1 })
    assert.equal(match.getState().events.length, 1)
  })

  it('is taken back by undo, and is the last undoable before that', () => {
    const { match } = open()
    match.record(START)
    match.record(ownGoalAction(match.getState(), 'g1')!)
    const last = lastUndoable(match.getState())
    assert.equal(last?.type, 'own_goal')
    assert.equal(match.record(undo(last!.commandId)), null)
    assert.deepEqual(match.getState().score, { green: 0, blue: 0 })
    assert.equal(lastUndoable(match.getState()), null)
  })
})

describe('goalAction', () => {
  it('gives the goal the screen recorded before, with and without an assist', () => {
    const { match } = open()
    match.record(START)
    const state = match.getState()
    assert.deepEqual(goalAction(state, 'g1', 'g2'), goal('g1', 'g2', 'green'))
    assert.deepEqual(goalAction(state, 'b1'), goal('b1', undefined, 'blue'))
    assert.deepEqual(goalAction(state, 'b1'), { type: 'goal', payload: { playerId: 'b1', teamId: 'blue' } })
    assert.equal(goalAction(state, 'nobody'), null)
  })
})

describe('cardAction', () => {
  const card = (playerId: string, teamId: string, colour: 'yellow' | 'red', suspensionMinutes?: 2 | 3) =>
    ({ type: 'card', payload: { playerId, teamId, card: colour, ...(suspensionMinutes && { suspensionMinutes }) } })

  it('gives yellow without minutes and red with the minutes chosen, for the player\'s team now', () => {
    const { match } = open()
    match.record(START)
    assert.deepEqual(cardAction(match.getState(), 'g1', 'yellow'), card('g1', 'green', 'yellow'))
    assert.deepEqual(cardAction(match.getState(), 'b1', 'red', 3), card('b1', 'blue', 'red', 3))
    // Minutes belong to red only, as in the web's dialog
    assert.deepEqual(cardAction(match.getState(), 'g1', 'yellow', 2), card('g1', 'green', 'yellow'))
    match.record(swap('g1', 'green', 'b1', 'blue'))
    assert.deepEqual(cardAction(match.getState(), 'g1', 'red', 2), card('g1', 'blue', 'red', 2))
    assert.equal(cardAction(match.getState(), 'nobody', 'red', 2), null)
  })

  it('gives red the confirm time when there is one, and never yellow, as the web\'s suspension_started_at', () => {
    const { match } = open()
    match.record(START)
    const at = '2026-12-04T17:00:35.000Z'
    assert.deepEqual(cardAction(match.getState(), 'b1', 'red', 3, at),
      { type: 'card', payload: { playerId: 'b1', teamId: 'blue', card: 'red', suspensionMinutes: 3, suspensionStartedAt: at } })
    assert.deepEqual(cardAction(match.getState(), 'g1', 'yellow', undefined, at), card('g1', 'green', 'yellow'))
    // Without one, the command is the shape earlier versions saved
    assert.deepEqual(cardAction(match.getState(), 'b1', 'red', 3), card('b1', 'blue', 'red', 3))
  })

  it('is recorded once the match has started, and counts for no score', () => {
    const { match } = open()
    match.record(START)
    assert.equal(match.record(cardAction(match.getState(), 'g1', 'red', 2)!), null)
    assert.equal(match.record(cardAction(match.getState(), 'b1', 'yellow')!), null)
    assert.deepEqual(match.getState().score, { green: 0, blue: 0 })
    assert.equal(lastUndoable(match.getState())?.type, 'card')
  })

  it('is refused before Start, for a waiting player, and in a league without cards, and nothing is saved', () => {
    const { sql, time, match } = open()
    assert.equal(match.record(cardAction(match.getState(), 'g1', 'yellow')!), 'clock_not_running')
    match.record(START)
    assert.equal(match.record(cardAction(match.getState(), 'y1', 'red', 2)!), 'player_not_playing')
    const noCards = openMatch(openSql(), time, { setup: { ...SETUP, features: { cards: false, swaps: true } } })
    noCards.record(START)
    assert.equal(noCards.record(cardAction(noCards.getState(), 'g1', 'yellow')!), 'feature_off')
    assert.equal(new SqlCommandLog(sql).read('a1', 'm1').filter((command) => command.type === 'card').length, 0)
  })
})

describe('swapAction', () => {
  it('gives both players the team they leave, and the recorder moves them', () => {
    const { match } = open()
    match.record(START)
    const action = swapAction(match.getState(), 'g1', 'b2')
    assert.deepEqual(action, swap('g1', 'green', 'b2', 'blue'))
    assert.equal(match.record(action!), null)
    assert.equal(match.getState().lineup.g1, 'blue')
    assert.equal(match.getState().lineup.b2, 'green')
  })

  it('reads the teams as they are now, after an earlier swap', () => {
    const { match } = open()
    match.record(swap('g1', 'green', 'y1', 'yellow'))
    assert.deepEqual(swapAction(match.getState(), 'y1', 'b1'), swap('y1', 'green', 'b1', 'blue'))
  })

  it('swaps with a waiting player, and before Start, as the web app does', () => {
    const { match } = open()
    const action = swapAction(match.getState(), 'y1', 'g2')
    assert.deepEqual(action, swap('y1', 'yellow', 'g2', 'green'))
    assert.equal(match.record(action!), null)
    assert.deepEqual(match.getState().score, { green: 0, blue: 0 })
    assert.equal(match.getState().lineup.y1, 'green')
  })

  it('is null for two teammates, the same player, or a player in no team, and saves nothing', () => {
    const { sql, match } = open()
    assert.equal(swapAction(match.getState(), 'g1', 'g2'), null)
    assert.equal(swapAction(match.getState(), 'g1', 'g1'), null)
    assert.equal(swapAction(match.getState(), 'g1', 'nobody'), null)
    assert.equal(new SqlCommandLog(sql).read('a1', 'm1').length, 0)
  })

  it('is undone like any other event: both players go back', () => {
    const { match } = open()
    match.record(START)
    match.record(swapAction(match.getState(), 'g1', 'b1')!)
    const last = lastUndoable(match.getState())
    assert.equal(last?.type, 'swap')
    match.record(undo(last!.commandId))
    assert.equal(match.getState().lineup.g1, 'green')
    assert.equal(match.getState().lineup.b1, 'blue')
  })
})
