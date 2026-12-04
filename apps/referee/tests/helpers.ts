import { DatabaseSync } from 'node:sqlite'
import { prepareDatabase, type Sql } from '../src/data/database.ts'
import { SqlCommandLog } from '../src/data/sqlCommandLog.ts'
import { MatchRecorder, type RecorderDeps } from '../src/domain/recorder.ts'
import type { Action, MatchSetup } from '../src/domain/types.ts'

export const SETUP: MatchSetup = {
  matchId: 'm1', leagueId: 'l1', number: 1, periodMinutes: 7, features: { cards: true, swaps: true },
  teams: [{ id: 'green', color: 'green' }, { id: 'blue', color: 'blue' }, { id: 'yellow', color: 'yellow' }],
  team1Id: 'green', team2Id: 'blue',
  players: ['g1', 'g2', 'b1', 'b2', 'y1'].map((id) => ({ id, name: id })),
  lineup: { g1: 'green', g2: 'green', b1: 'blue', b2: 'blue', y1: 'yellow' },
}

export const START: Action = { type: 'clock_start', payload: {} }
export const PAUSE: Action = { type: 'clock_pause', payload: {} }
/** teamId is the team the player is in. Without it, the one he started in. */
export const goal = (playerId: string, assistId?: string, teamId = startTeam(playerId)): Action =>
  ({ type: 'goal', payload: { playerId, teamId, ...(assistId && { assistId }) } })
export const ownGoal = (playerId: string, teamId = startTeam(playerId)): Action => ({ type: 'own_goal', payload: { playerId, teamId } })
const startTeam = (playerId: string) => SETUP.lineup[playerId] ?? 'none'
export const undo = (target: string): Action => ({ type: 'undo', payload: { target } })
export const swap = (playerA: string, teamA: string, playerB: string, teamB: string): Action =>
  ({ type: 'swap', payload: { playerA, teamA, playerB, teamB } })

export interface TestSql extends Sql {
  close(): void
}

/** The same SQL as on the phone, on Node's SQLite. */
export function openSql(path = ':memory:'): TestSql {
  const db = new DatabaseSync(path)
  try {
    const sql: TestSql = {
      exec: (text) => db.exec(text),
      run: (text, ...params) => {
        db.prepare(text).run(...params)
      },
      all: <Row>(text: string, ...params: (string | number | null)[]) => db.prepare(text).all(...params) as Row[],
      close: () => db.close(),
    }
    prepareDatabase(sql)
    return sql
  } catch (error) {
    db.close()
    throw error
  }
}

/** A clock the test moves by hand. */
export class FakeTime {
  ms = Date.parse('2026-12-04T17:00:00.000Z')
  readonly now = () => this.ms
  pass(seconds: number): void {
    this.ms += seconds * 1000
  }
}

let ids = 0
export const newId = () => `c${++ids}`

export function openMatch(sql: Sql, time: FakeTime, over: Partial<RecorderDeps> = {}): MatchRecorder {
  return new MatchRecorder({
    setup: SETUP, accountId: 'a1', deviceId: 'phone', leaseEpoch: 1, log: new SqlCommandLog(sql),
    now: time.now, newId, onSaved: () => {}, ...over,
  })
}
