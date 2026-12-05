import { openDatabaseSync } from 'expo-sqlite'
import type { Sql } from './database.ts'

export function openExpoSql(name: string): Sql {
  const db = openDatabaseSync(name)
  return {
    exec: (sql) => db.execSync(sql),
    run: (sql, ...params) => {
      db.runSync(sql, params)
    },
    all: <Row>(sql: string, ...params: (string | number | null)[]) => db.getAllSync<Row>(sql, params),
  }
}
