import type { Settings } from '../ports.ts'

/** The few SQLite calls this app makes. The phone uses expo-sqlite, the tests use Node's own SQLite with the same SQL. */
export interface Sql {
  exec(sql: string): void
  run(sql: string, ...params: (string | number | null)[]): void
  all<Row>(sql: string, ...params: (string | number | null)[]): Row[]
}

const VERSION = 1

const SCHEMA = `
  CREATE TABLE commands (
    position INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL,
    match_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    command_id TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL,
    UNIQUE (match_id, device_id, seq)
  ) STRICT;
  CREATE TABLE answers (
    command_id TEXT PRIMARY KEY REFERENCES commands (command_id),
    result TEXT NOT NULL CHECK (result IN ('accepted', 'duplicate', 'refused')),
    reason TEXT
  ) STRICT;
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

  CREATE TRIGGER commands_stay BEFORE DELETE ON commands BEGIN SELECT RAISE(ABORT, 'commands are never deleted'); END;
  CREATE TRIGGER commands_are_final BEFORE UPDATE ON commands BEGIN SELECT RAISE(ABORT, 'commands are never changed'); END;
`

/**
 * Throws when the file can't be read, and never deletes or replaces it: it may hold the only copy of a match.
 *
 * In WAL mode a change is in the log completely or not at all, and FULL waits for the disk at every change. So what was saved
 * survives the app being killed and the phone losing power, and a half-written change is dropped at the next start.
 */
export function prepareDatabase(sql: Sql): void {
  sql.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;')
  const version = sql.all<{ user_version: number }>('PRAGMA user_version')[0]?.user_version
  if (version === VERSION) return
  if (version !== 0) throw new Error(`The saved data is of version ${version}, and this app knows ${VERSION}.`)
  sql.exec(`BEGIN IMMEDIATE; ${SCHEMA} PRAGMA user_version = ${VERSION}; COMMIT;`)
}

export class SqlSettings implements Settings {
  private readonly sql: Sql

  constructor(sql: Sql) {
    this.sql = sql
  }

  get(key: string): string | null {
    return this.sql.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)[0]?.value ?? null
  }

  set(key: string, value: string | null): void {
    if (value === null) this.sql.run('DELETE FROM settings WHERE key = ?', key)
    else this.sql.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)
  }
}
