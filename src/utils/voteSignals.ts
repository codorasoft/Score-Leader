// Signs, for the coach, that an open vote may not reflect the group. Ballots are not checked against people
// (anyone with the link can vote), so these are warnings to look at, never proof either way.

// Ballots arriving this fast are not people tapping a link
export const BURST_BALLOTS = 10
export const BURST_SECONDS = 10

export type VoteSignal = 'over' | 'burst'

// `times` are the ballots' timestamps; `playersPresent` is how many players the booking had, or 0 when unknown.
export function voteSignals(times: readonly string[], playersPresent: number): VoteSignal[] {
  const signals: VoteSignal[] = []
  if (playersPresent > 0 && times.length > playersPresent) signals.push('over')

  const ms = times.map((t) => Date.parse(t)).filter((n) => Number.isFinite(n)).sort((a, b) => a - b)
  for (let i = 0; i + BURST_BALLOTS - 1 < ms.length; i++) {
    if (ms[i + BURST_BALLOTS - 1]! - ms[i]! <= BURST_SECONDS * 1000) { signals.push('burst'); break }
  }
  return signals
}
