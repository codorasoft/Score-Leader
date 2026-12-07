import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cardAction } from '../src/domain/actions.ts'
import { lastUndoable } from '../src/domain/match.ts'
import { openSuspensions } from '../src/domain/suspensions.ts'
import type { Action } from '../src/domain/types.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import { FakeTime, openMatch, openSql, PAUSE, START, undo } from './helpers.ts'

function open() {
  const sql = openSql()
  const time = new FakeTime()
  const match = openMatch(sql, time)
  match.record(START)
  return { sql, time, match }
}

const red = (playerId: string, teamId: string, suspensionMinutes?: 2 | 3): Action =>
  ({ type: 'card', payload: { playerId, teamId, card: 'red', ...(suspensionMinutes && { suspensionMinutes }) } })

const left = (match: ReturnType<typeof open>['match'], time: FakeTime) =>
  openSuspensions(match.getState(), time.now()).map(({ event, remainingSeconds }) => [event.payload.playerId, remainingSeconds])

/** The web app's countdown, SuspensionCountdown.tsx: `Math.max(0, totalSeconds - Math.floor((serverNow() - started) / 1000))`. */
const webRemaining = (minutes: number | null, startedMs: number, nowMs: number) =>
  Math.max(0, (minutes ?? 2) * 60 - Math.floor((nowMs - startedMs) / 1000))

describe('openSuspensions', () => {
  it('counts a red card\'s minutes down from the moment of the tap, and says 0 once they are over', () => {
    const { time, match } = open()
    time.pass(10)
    match.record(red('g1', 'green', 2))
    assert.deepEqual(left(match, time), [['g1', 120]])
    time.pass(59.5)
    assert.deepEqual(left(match, time), [['g1', 61]])
    time.pass(60.5)
    assert.deepEqual(left(match, time), [['g1', 0]])
    // It stays, as on the web, until Return early (step A5)
    time.pass(600)
    assert.deepEqual(left(match, time), [['g1', 0]])
  })

  it('has the web app\'s time left at every moment, for 2, 3 and no minutes', () => {
    for (const minutes of [2, 3, undefined] as const) {
      const { match } = open()
      const moment = match.moment()
      match.record(red('b1', 'blue', minutes), moment)
      const started = Date.parse(moment.occurredAt)
      for (let ms = 0; ms <= 200_000; ms += 250) {
        assert.equal(openSuspensions(match.getState(), started + ms)[0]?.remainingSeconds, webRemaining(minutes ?? null, started, started + ms), `${minutes} min, ${ms} ms`)
      }
    }
  })

  it('never shows more than the whole suspension when the phone\'s time goes back', () => {
    const { time, match } = open()
    match.record(red('g1', 'green', 3))
    assert.deepEqual(openSuspensions(match.getState(), time.now() - 60_000).map((s) => s.remainingSeconds), [180])
  })

  it('runs on while the match clock is paused: wall-clock time, as on the web', () => {
    const { time, match } = open()
    match.record(red('g1', 'green', 2))
    match.record(PAUSE)
    time.pass(90)
    assert.deepEqual(left(match, time), [['g1', 30]])
  })

  it('is the same after the app is killed and opened again, because it comes from the saved card', () => {
    const { sql, time, match } = open()
    match.record(red('g1', 'green', 3))
    time.pass(100)
    const before = left(match, time)
    const reopened = openMatch(sql, time)
    assert.deepEqual(left(reopened, time), before)
    assert.deepEqual(before, [['g1', 80]])
  })

  it('leaves out yellow cards and an undone red card, and keeps the order of the cards', () => {
    const { time, match } = open()
    match.record(cardAction(match.getState(), 'b2', 'yellow')!)
    match.record(red('g1', 'green', 2))
    time.pass(30)
    match.record(red('b1', 'blue', 3))
    assert.deepEqual(left(match, time), [['g1', 90], ['b1', 180]])
    match.record(undo(lastUndoable(match.getState())!.commandId))
    assert.deepEqual(left(match, time), [['g1', 90]])
  })
})

describe('the suspension starts at the confirm, and older cards count as before', () => {
  /** The tap on Card, `questions` seconds in the questions, then red with these minutes at the confirm. */
  function redAfterQuestions(match: ReturnType<typeof open>['match'], time: FakeTime, playerId: string, questions: number, minutes: 2 | 3) {
    const tap = match.moment()
    time.pass(questions)
    const action = cardAction(match.getState(), playerId, 'red', minutes, new Date(time.now()).toISOString())!
    assert.equal(match.record(action, tap), null)
    return tap
  }

  it('leaves the whole suspension at the confirm, however long the questions took, and keeps the tap as the card\'s moment', () => {
    const { time, match } = open()
    time.pass(60)
    const tap = redAfterQuestions(match, time, 'g1', 35, 2)
    assert.deepEqual(left(match, time), [['g1', 120]])
    time.pass(30)
    assert.deepEqual(left(match, time), [['g1', 90]])
    const [card] = match.getState().events
    assert.equal(card?.occurredAt, tap.occurredAt)
    assert.equal(card?.clock.elapsedSeconds, 60)
    // The web's formula from its suspension_started_at, which is the confirm
    const confirm = Date.parse(tap.occurredAt) + 35_000
    for (let ms = 0; ms <= 200_000; ms += 250) {
      assert.equal(openSuspensions(match.getState(), confirm + ms)[0]?.remainingSeconds, webRemaining(2, confirm, confirm + ms), `${ms} ms`)
    }
  })

  it('runs on from the confirm while the match clock is paused, and is the same after the app is killed', () => {
    const { sql, time, match } = open()
    redAfterQuestions(match, time, 'b1', 35, 3)
    match.record(PAUSE)
    time.pass(100)
    assert.deepEqual(left(match, time), [['b1', 80]])
    assert.deepEqual(left(openMatch(sql, time), time), [['b1', 80]])
  })

  it('counts a card saved by an earlier version, without the confirm time, from its tap exactly as before', () => {
    const { sql, time, match } = open()
    const tap = match.moment()
    // The body an earlier version wrote to SQLite: a v1 card with no suspensionStartedAt
    new SqlCommandLog(sql).append('a1', {
      v: 1, type: 'card', payload: { playerId: 'g1', teamId: 'green', card: 'red', suspensionMinutes: 2 }, ...tap,
      matchId: 'm1', leagueId: 'l1', deviceId: 'phone', leaseEpoch: 1,
    })
    time.pass(35)
    const reopened = openMatch(sql, time)
    assert.deepEqual(left(reopened, time), [['g1', 85]])
    // A new card in the same match starts at its confirm
    redAfterQuestions(reopened, time, 'b1', 35, 2)
    assert.deepEqual(left(reopened, time), [['g1', 50], ['b1', 120]])
  })

  it('uses the tap when the confirm time can\'t be read, or is before the tap', () => {
    for (const [startedAt, expected] of [['not a time', 85], ['2026-12-04T16:00:00.000Z', 85]] as const) {
      const { time, match } = open()
      const tap = match.moment()
      match.record({ type: 'card', payload: { playerId: 'g1', teamId: 'green', card: 'red', suspensionMinutes: 2, suspensionStartedAt: startedAt } }, tap)
      time.pass(35)
      assert.deepEqual(left(match, time), [['g1', expected]], startedAt)
    }
  })

  it('keeps the first confirm when Yes is tapped twice: it is the same command', () => {
    const { time, match } = open()
    const tap = match.moment()
    time.pass(10)
    const first = cardAction(match.getState(), 'g1', 'red', 2, new Date(time.now()).toISOString())!
    match.record(first, tap)
    time.pass(1)
    const second = cardAction(match.getState(), 'g1', 'red', 2, new Date(time.now()).toISOString())!
    match.record(second, tap)
    assert.equal(match.getState().events.length, 1)
    assert.deepEqual(left(match, time), [['g1', 119]])
  })
})
