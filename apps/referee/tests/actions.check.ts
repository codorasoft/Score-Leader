import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { goalAction, ownGoalAction } from '../src/domain/actions.ts'
import { lastUndoable } from '../src/domain/match.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import { FakeTime, goal, openMatch, openSql, ownGoal, PAUSE, START, swap, undo } from './helpers.ts'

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
