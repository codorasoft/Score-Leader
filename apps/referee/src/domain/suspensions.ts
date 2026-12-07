import type { MatchEvent, MatchState } from './match.ts'

/** Minutes of a red card that has none, as the web app's countdown (`SuspensionCountdown.tsx`: `suspension_minutes ?? 2`). */
export const DEFAULT_SUSPENSION_MINUTES = 2

export interface Suspension {
  event: Extract<MatchEvent, { type: 'card' }>
  /** 0 once it is over: then the player may come back. */
  remainingSeconds: number
}

/**
 * The red cards' suspensions, in the order the cards were given, with the time left at `now` (server time in milliseconds).
 *
 * Always worked out from the saved card and its minutes, never counted by a timer: a phone in a pocket, a killed app
 * or a paused clock change nothing. It is wall-clock time, as on the web (owner's decision): the suspension runs
 * on while the match clock is paused.
 *
 * It starts at the confirm, `suspensionStartedAt`, as the web's `suspension_started_at`. A card saved without it, by an
 * earlier version, counts from its `occurredAt`, as it always did.
 *
 * As on the web, an ended suspension stays on the list, saying the player may come back. The web takes it away with
 * "Return early"; that needs a new command and is step A5. An undone card is gone at once.
 */
export function openSuspensions(state: MatchState, now: number): Suspension[] {
  return state.events.flatMap((event) => {
    if (event.type !== 'card' || event.undone || event.payload.card !== 'red') return []
    const total = (event.payload.suspensionMinutes ?? DEFAULT_SUSPENSION_MINUTES) * 60
    const passed = Math.floor((now - suspensionStart(event)) / 1000)
    // The web's formula (SuspensionCountdown.tsx), and never more than the whole suspension if the phone's time jumps back
    return [{ event, remainingSeconds: Math.min(total, Math.max(0, total - passed)) }]
  })
}

/**
 * When the suspension started, in milliseconds: the confirm, or the tap when the card has no confirm time or one that
 * can't be read. Never before the tap, should the phone's idea of server time have moved back between the two.
 */
export function suspensionStart(event: Suspension['event']): number {
  const tap = Date.parse(event.occurredAt)
  const confirm = event.payload.suspensionStartedAt === undefined ? Number.NaN : Date.parse(event.payload.suspensionStartedAt)
  return Number.isFinite(confirm) ? Math.max(tap, confirm) : tap
}
