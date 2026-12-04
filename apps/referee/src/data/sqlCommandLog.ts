import type { Answer, Command } from '../domain/types.ts'
import type { Sql } from './database.ts'
import type { CommandLog } from '../ports.ts'

interface Row {
  body: string
  reason: string | null
}

const COMMANDS = 'SELECT body, result, reason FROM commands LEFT JOIN decisions USING (command_id) WHERE account_id = ?'

export class SqlCommandLog implements CommandLog {
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
  }

  append(accountId: string, command: Omit<Command, 'seq'>): void {
    const { commandId, matchId, deviceId } = command
    // Per match and device, as the server counts: another account on this phone goes on from the same number.
    // One statement adds a row or nothing. A row that took the same number meanwhile would make it fail, not overwrite.
    this.sql.run(
      `INSERT INTO commands (account_id, match_id, device_id, seq, command_id, body)
       SELECT ?1, ?2, ?3, n, ?4, json_set(?5, '$.seq', n)
       FROM (SELECT coalesce(max(seq), 0) + 1 AS n FROM commands WHERE match_id = ?2 AND device_id = ?3)
       WHERE true ON CONFLICT (command_id) DO NOTHING`,
      accountId, matchId, deviceId, commandId, JSON.stringify(command),
    )
  }

  read(accountId: string, matchId: string): Command[] {
    return this.commands(`AND match_id = ? AND result IS NOT 'refused'`, accountId, matchId)
  }

  waiting(accountId: string): Command[] {
    return this.commands('AND result IS NULL', accountId)
  }

  refused(accountId: string): { command: Command; reason: string }[] {
    return this.sql.all<Row>(`${COMMANDS} AND result = 'refused' ORDER BY position`, accountId)
      .map((row) => ({ command: JSON.parse(row.body) as Command, reason: row.reason ?? '' }))
  }

  answer(answer: Answer): void {
    if (answer.status === 'deferred') return
    const decision = answer.status === 'duplicate' ? answer.original : answer
    this.sql.run(
      'INSERT INTO decisions VALUES (?, ?, ?) ON CONFLICT (command_id) DO NOTHING',
      answer.commandId, decision.status, decision.status === 'refused' ? decision.reason : null,
    )
  }

  private commands(where: string, ...params: string[]): Command[] {
    return this.sql.all<Row>(`${COMMANDS} ${where} ORDER BY position`, ...params).map((row) => JSON.parse(row.body) as Command)
  }
}
