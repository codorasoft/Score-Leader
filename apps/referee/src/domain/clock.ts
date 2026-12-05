/**
 * The clock is never counted by a timer. It is a start time and the seconds before it, so it is right after the app was
 * in the background, the phone slept or the process was killed. A timer only redraws it.
 */
export interface MatchClock {
  period: number
  status: 'stopped' | 'running' | 'paused'
  /** Milliseconds since 1970 in server time. Null unless running. */
  startedAt: number | null
  /** On the clock when it last started, or now if it is not running. */
  elapsedSeconds: number
}

export const NEW_CLOCK: MatchClock = { period: 1, status: 'stopped', startedAt: null, elapsedSeconds: 0 }

export function elapsedAt(clock: MatchClock, now: number): number {
  if (clock.startedAt === null) return clock.elapsedSeconds
  return clock.elapsedSeconds + Math.max(0, Math.floor((now - clock.startedAt) / 1000))
}

export const formatDuration = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

/** Past the period's length the clock stands still and the rest is added time. */
export function splitAddedTime(elapsed: number, periodSeconds: number): { regular: number; added: number } {
  return { regular: Math.min(elapsed, periodSeconds), added: Math.max(0, elapsed - periodSeconds) }
}
