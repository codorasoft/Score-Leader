import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { SqlSettings } from '../src/data/database.ts'
import { deliver, noServer } from '../src/data/delivery.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import type { Answer, Command } from '../src/domain/types.ts'
import { FakeTime, goal, openMatch, openSql, START, undo } from './helpers.ts'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'referee-'))
})
afterEach(() => rmSync(folder, { recursive: true }))

describe('on the disk', () => {
  it('has every command at the moment record() returns, and after a restart', () => {
    const path = join(folder, 'log.db')
    const time = new FakeTime()
    const running = openSql(path)
    const match = openMatch(running, time)
    match.record(START)
    time.pass(30)
    match.record(goal('g1', 'g2'))

    // The first connection stays open, as if the process had been killed: nothing was closed or flushed for it.
    const restarted = openSql(path)
    assert.deepEqual(openMatch(restarted, time).getState(), match.getState())
    restarted.close()
    running.close()
  })

  it('drops a command that was only half written, and keeps all those before it', () => {
    const path = join(folder, 'log.db')
    const sql = openSql(path)
    const match = openMatch(sql, new FakeTime())
    // A state of the files after every command, as they would be if the phone had lost power right then
    const walSizes: number[] = []
    for (const action of [START, goal('g1'), goal('b1'), goal('g2')]) {
      match.record(action)
      walSizes.push(statSync(`${path}-wal`).size)
    }
    const [, , third, fourth] = walSizes
    assert.ok(third && fourth && fourth > third, 'the last command is at the end of the write-ahead log')

    let seen = 0
    for (let size = third; size < fourth; size += 97) {
      const torn = join(folder, `torn-${size}.db`)
      copyFileSync(path, torn)
      copyFileSync(`${path}-wal`, `${torn}-wal`)
      truncateSync(`${torn}-wal`, size)
      const reopened = openSql(torn)
      const recovered = openMatch(reopened, new FakeTime())
      assert.deepEqual(recovered.getState().score, { green: 1, blue: 1 })
      // Recording goes on with the number the lost command had
      recovered.record(goal('g2'))
      const commands = new SqlCommandLog(reopened).read('a1', 'm1')
      assert.deepEqual(commands.map((command) => command.seq), [1, 2, 3, 4])
      reopened.close()
      seen++
    }
    assert.ok(seen > 20)
    sql.close()
  })

  it('refuses to open a damaged file or one of a newer version, and leaves it as it is', () => {
    const damaged = join(folder, 'damaged.db')
    writeFileSync(damaged, 'x'.repeat(5000))
    assert.throws(() => openSql(damaged))
    assert.equal(readFileSync(damaged, 'utf8'), 'x'.repeat(5000))

    const newer = join(folder, 'newer.db')
    const sql = openSql(newer)
    openMatch(sql, new FakeTime()).record(START)
    sql.exec('PRAGMA user_version = 99')
    sql.close()
    assert.throws(() => openSql(newer), /version 99/)
    assert.ok(existsSync(newer))
  })

  it('never changes or deletes a command', () => {
    const sql = openSql()
    openMatch(sql, new FakeTime()).record(START)
    assert.throws(() => sql.exec('DELETE FROM commands'), /never deleted/)
    assert.throws(() => sql.exec(`UPDATE commands SET body = '{}'`), /never changed/)
  })

  it('shows nothing that could not be saved', () => {
    const log = new SqlCommandLog(openSql())
    let full = false
    const match = openMatch(openSql(), new FakeTime(), {
      log: {
        read: (account, id) => log.read(account, id),
        waiting: (account) => log.waiting(account),
        refused: (account) => log.refused(account),
        answer: (answer) => log.answer(answer),
        append: (account, command) => {
          if (full) throw new Error('database or disk is full')
          log.append(account, command)
        },
      },
    })
    match.record(START)
    full = true
    const moment = match.moment()
    assert.throws(() => match.record(goal('g1'), moment), /full/)
    assert.equal(match.getState().score.green, 0)
    full = false
    assert.equal(match.record(goal('g1'), moment), null)
    assert.equal(match.getState().score.green, 1)
  })
})

it('keeps a command in the format that is sent, without anything to add later', () => {
  const sql = openSql()
  const time = new FakeTime()
  const match = openMatch(sql, time, { newId: () => 'id-1' })
  time.pass(5)
  match.record(START)
  time.pass(61)
  match.record(goal('g1', 'g2'), { ...match.moment(), commandId: 'id-2' })
  const same = { v: 1, matchId: 'm1', leagueId: 'l1', deviceId: 'phone', leaseEpoch: 1 }
  assert.deepEqual(new SqlCommandLog(sql).read('a1', 'm1'), [
    { ...same, commandId: 'id-1', seq: 1, type: 'clock_start', payload: {}, occurredAt: '2026-12-04T17:00:05.000Z', clock: { period: 1, elapsedSeconds: 0 } },
    {
      ...same, commandId: 'id-2', seq: 2, type: 'goal', payload: { playerId: 'g1', teamId: 'green', assistId: 'g2' },
      occurredAt: '2026-12-04T17:01:06.000Z', clock: { period: 1, elapsedSeconds: 61 },
    },
  ])
})

describe('accounts on one phone', () => {
  it('each see and send their own commands only, in both directions', () => {
    const sql = openSql()
    const log = new SqlCommandLog(sql)
    const time = new FakeTime()
    const first = openMatch(sql, time)
    first.record(START)
    first.record(goal('g1'))

    const second = openMatch(sql, time, { accountId: 'a2' })
    assert.deepEqual(second.getState().score, { green: 0, blue: 0 })
    second.record(START)
    assert.equal(log.waiting('a2').length, 1)
    assert.equal(log.waiting('a1').length, 2)

    assert.deepEqual(openMatch(sql, time).getState(), first.getState())
  })

  it('forget who is signed in, but not what was recorded', () => {
    const sql = openSql()
    const settings = new SqlSettings(sql)
    settings.set('account', 'a1')
    settings.set('account', 'a2')
    assert.equal(settings.get('account'), 'a2')
    openMatch(sql, new FakeTime()).record(START)
    settings.set('account', null)
    assert.equal(settings.get('account'), null)
    assert.equal(new SqlCommandLog(sql).waiting('a1').length, 1)
  })
})

describe('answers', () => {
  function recorded() {
    const sql = openSql()
    const match = openMatch(sql, new FakeTime())
    const log = new SqlCommandLog(sql)
    match.record(START)
    match.record(goal('g1'))
    match.record(goal('b1'))
    return { sql, log, reopen: () => openMatch(sql, new FakeTime()) }
  }
  const answering = (answer: (command: Command, index: number) => Answer | null) => {
    const sent: string[][] = []
    return {
      sent,
      send: async (commands: readonly Command[]) => {
        sent.push(commands.map((command) => command.type))
        return commands.map(answer).filter((one) => one !== null)
      },
    }
  }

  it('keep everything waiting, in order, while there is no server', async () => {
    const { log } = recorded()
    await deliver('a1', log, noServer)
    assert.deepEqual(log.waiting('a1').map((command) => command.type), ['clock_start', 'goal', 'goal'])
  })

  it('keep everything waiting when the request fails', async () => {
    const { log } = recorded()
    const before = log.waiting('a1')
    await assert.rejects(deliver('a1', log, { send: () => Promise.reject(new Error('400')) }), /400/)
    assert.deepEqual(log.waiting('a1'), before)
    assert.deepEqual(log.refused('a1'), [])
  })

  it('take a refused goal off the score, keep it for a person, and never send it again', async () => {
    const { log, reopen } = recorded()
    const refusing = answering((command, index) => index === 1
      ? { commandId: command.commandId, status: 'refused', reason: 'taken_over' }
      : { commandId: command.commandId, status: 'accepted' })
    await deliver('a1', log, refusing)
    await deliver('a1', log, refusing)
    assert.equal(refusing.sent.length, 1)
    assert.deepEqual(log.refused('a1').map(({ command, reason }) => [command.type, reason]), [['goal', 'taken_over']])
    assert.deepEqual(log.refused('a2'), [])
    assert.deepEqual(reopen().getState().score, { green: 0, blue: 1 })
  })

  it('send only what has no answer yet, with the same ids and numbers', async () => {
    const { log } = recorded()
    const before = log.waiting('a1')
    await deliver('a1', log, answering((command, index) => index === 0 ? { commandId: command.commandId, status: 'accepted' } : null))
    assert.deepEqual(log.waiting('a1'), before.slice(1))
  })

  it('with a duplicate count as the first decision', () => {
    const { log, reopen } = recorded()
    const [start, first, second] = log.waiting('a1')
    assert.ok(start && first && second)
    log.answer({ commandId: first.commandId, status: 'duplicate', original: { status: 'refused', reason: 'taken_over' } })
    log.answer({ commandId: second.commandId, status: 'duplicate', original: { status: 'accepted' } })
    assert.deepEqual(reopen().getState().score, { green: 0, blue: 1 })
    assert.deepEqual(log.waiting('a1'), [start])
  })

  it('that defer decide nothing: everything stays, and can still be accepted later', async () => {
    const { log, reopen } = recorded()
    const before = log.waiting('a1')
    await deliver('a1', log, answering((command) => ({ commandId: command.commandId, status: 'deferred', reason: 'not_allowed' })))
    assert.deepEqual(log.waiting('a1'), before)
    assert.deepEqual(reopen().getState().score, { green: 1, blue: 1 })
    await deliver('a1', log, answering((command) => ({ commandId: command.commandId, status: 'accepted' })))
    assert.deepEqual(log.waiting('a1'), [])
  })

  it('are final: a later one does not turn a refused command into an accepted one', () => {
    const { log } = recorded()
    const { commandId } = log.waiting('a1')[0] ?? assert.fail()
    log.answer({ commandId, status: 'refused', reason: 'match_finished' })
    log.answer({ commandId, status: 'accepted' })
    assert.equal(log.refused('a1').length, 1)
  })

  it('leave an undo of a refused goal without effect', () => {
    const { log, reopen } = recorded()
    const target = log.waiting('a1')[2] ?? assert.fail()
    reopen().record(undo(target.commandId))
    log.answer({ commandId: target.commandId, status: 'refused', reason: 'player_not_playing' })
    assert.deepEqual(reopen().getState().score, { green: 1, blue: 0 })
  })
})
