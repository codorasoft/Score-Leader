import assert from 'node:assert/strict'
import { it } from 'node:test'
import { splitAddedTime } from '../src/domain/clock.ts'
import { FakeTime, openMatch, openSql, PAUSE, START } from './helpers.ts'

it('is right after a long time in the background, with no timer running', () => {
  const time = new FakeTime()
  const match = openMatch(openSql(), time)
  assert.equal(match.elapsed(), 0)
  match.record(START)
  time.pass(25 * 60)
  assert.equal(match.elapsed(), 25 * 60)
})

it('goes on through a killed app, and leaves pauses out', () => {
  const sql = openSql()
  const time = new FakeTime()
  const before = openMatch(sql, time)
  before.record(START)
  time.pass(100)
  before.record(PAUSE)
  time.pass(40)
  before.record(START)
  time.pass(20)

  const after = openMatch(sql, time)
  assert.equal(after.elapsed(), 120)
  time.pass(5)
  assert.equal(after.elapsed(), 125)

  after.record(PAUSE)
  time.pass(1000)
  assert.equal(openMatch(sql, time).elapsed(), 125)
})

it('pauses at the time that was on the button, whenever it is replayed', () => {
  const sql = openSql()
  const time = new FakeTime()
  const match = openMatch(sql, time)
  match.record(START)
  time.pass(59.9)
  match.record(PAUSE)
  assert.equal(match.elapsed(), 59)
  assert.equal(openMatch(sql, time).elapsed(), 59)
})

it('never runs backwards past its start when the phone clock is set back', () => {
  const time = new FakeTime()
  const match = openMatch(openSql(), time)
  match.record(START)
  time.pass(-3600)
  assert.equal(match.elapsed(), 0)
})

it('shows what is past the end of the period as added time', () => {
  assert.deepEqual(splitAddedTime(419, 420), { regular: 419, added: 0 })
  assert.deepEqual(splitAddedTime(420, 420), { regular: 420, added: 0 })
  assert.deepEqual(splitAddedTime(500, 420), { regular: 420, added: 80 })
})
