import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cardAction } from '../src/domain/actions.ts'
import { lastUndoable } from '../src/domain/match.ts'
import { openSuspensions } from '../src/domain/suspensions.ts'
import type { Action } from '../src/domain/types.ts'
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
