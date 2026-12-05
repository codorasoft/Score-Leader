import type { TFunction } from 'i18next'
import type { Refused } from '../lib/outbox'
import { formatDuration } from './matchClock'

const EVENTS: Record<string, string> = {
  goal: 'match.undoGoal', penalty_goal: 'match.undoGoal', own_goal: 'match.undoOwnGoal',
  yellow_card: 'match.undoYellow', red_card: 'match.undoRed', interception: 'match.undoInterception',
}
// The security rules, a missing row, a row of another league, or an update or delete that found
// nothing: for a change that was right when it was made, something it needs has gone since
const GONE = ['42501', '23503', 'P0001']

// A refused change in the coach's words: what it was, the time on the match clock, and why
export function describeRefused({ ops, code, status }: Refused, t: TFunction) {
  const about = ops[0]?.about
  const name = (id: unknown) => about?.names[String(id)] ?? '?'
  const rows = ops.flatMap((op) => op.kind === 'insert' ? [op.row] : [])
  const values = ops.flatMap((op) => op.kind === 'update' && op.table === 'matches' ? [op.values] : [])[0] ?? {}
  const main = about?.undone ?? rows[0]
  const assist = rows.find((row) => row.event_type === 'assist')

  const event = () => {
    if (main?.event_type === 'swap' || ops.some((op) => op.table === 'team_players')) {
      const [a = '?', b = '?'] = Object.values(about?.names ?? {})
      return t('match.undoSwap', { a, b })
    }
    if (main && EVENTS[String(main.event_type)]) {
      return t(EVENTS[String(main.event_type)], { name: name(main.player_id) })
        + (assist ? ` · ${t('timeline.assist', { name: name(assist.player_id) })}` : '')
    }
    if (assist) return t('timeline.assist', { name: name(assist.player_id) })
    if (values.period === 5) return t('match.goToPenalties')
    if (values.timer_status) {
      return t({ running: 'match.start', paused: 'match.pause' }[String(values.timer_status)] ?? 'offline.refusedPeriodEnd')
    }
    return t('team1_score' in values || 'team2_score' in values ? 'offline.refusedScore' : 'offline.refusedChange')
  }
  const seconds = main ? main.elapsed_seconds : values.timer_elapsed_seconds
  return {
    what: about?.undone ? t('offline.refusedUndo', { what: event() }) : event(),
    clock: typeof seconds === 'number' ? formatDuration(seconds) : null,
    why: t((code ? GONE.includes(code) : status < 300) ? 'offline.refusedGone' : 'offline.refusedOther'),
  }
}
