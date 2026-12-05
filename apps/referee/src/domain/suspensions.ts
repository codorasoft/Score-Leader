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
 * Always worked out from the card's `occurredAt` and its minutes, never counted by a timer: a phone in a pocket, a killed app
 * or a paused clock change nothing. It is wall-clock time, as on the web (readiness plan, decision 2): the suspension runs
 * on while the match clock is paused.
 *
 * As on the web, an ended suspension stays on the list, saying the player may come back. The web takes it away with
 * "Return early"; that needs a new command and is step A5. An undone card is gone at once.
 */
export function openSuspensions(state: MatchState, now: number): Suspension[] {
  return state.events.flatMap((event) => {
    if (event.type !== 'card' || event.undone || event.payload.card !== 'red') return []
    const total = (event.payload.suspensionMinutes ?? DEFAULT_SUSPENSION_MINUTES) * 60
    const passed = Math.floor((now - Date.parse(event.occurredAt)) / 1000)
    // The web's formula (SuspensionCountdown.tsx), and never more than the whole suspension if the phone's time jumps back
    return [{ event, remainingSeconds: Math.min(total, Math.max(0, total - passed)) }]
  })
}
