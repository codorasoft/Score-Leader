import { randomUUID } from 'expo-crypto'
import { prepareDatabase, SqlSettings } from './data/database.ts'
import { deliver, noServer } from './data/delivery.ts'
import { DemoAuth, demoLeagues } from './data/demo.ts'
import { openExpoSql } from './data/expoSql.ts'
import { SqlCommandLog } from './data/sqlCommandLog.ts'
import { MatchRecorder } from './domain/recorder.ts'
import type { MatchSetup } from './domain/types.ts'
import { savedLanguage, translate } from './i18n/translate.ts'
import type { AuthGateway, CommandLog, LeagueRepository, Settings } from './ports.ts'
import type { Listening } from './voice/listening.ts'
import { openListening } from './voice/openListening.ts'

export interface Services {
  settings: Settings
  auth: AuthGateway
  leagues: LeagueRepository
  log: CommandLog
  openMatch(accountId: string, setup: MatchSetup): MatchRecorder
  /** Gets texts and nothing else: listening has no way to the log, the recorder or the clock of a match. */
  listening: Listening
}

/** The one place that says which implementation the app runs on. Throws when the saved data can't be opened. */
export function openServices(): Services {
  const sql = openExpoSql('referee.db')
  prepareDatabase(sql)
  const settings = new SqlSettings(sql)
  const log = new SqlCommandLog(sql)
  const deviceId = settings.get('deviceId') ?? randomUUID()
  settings.set('deviceId', deviceId)
  return {
    settings,
    auth: new DemoAuth(settings),
    leagues: demoLeagues,
    log,
    openMatch: (accountId, setup) => new MatchRecorder({
      setup, accountId, deviceId, log,
      leaseEpoch: 1, // the demo has no server to grant one
      now: Date.now, // nor one to ask for the time
      newId: randomUUID,
      onSaved: () => {
        deliver(accountId, log, noServer).catch((error: unknown) => console.warn('Not delivered', error))
      },
    }),
    listening: openListening(() => {
      const language = savedLanguage(settings)
      return {
        title: translate(language, 'listen.notification.title'),
        text: translate(language, 'listen.notification.text'),
        pause: translate(language, 'listen.notification.pause'),
        resume: translate(language, 'listen.notification.resume'),
        stop: translate(language, 'listen.notification.stop'),
      }
    }),
  }
}
