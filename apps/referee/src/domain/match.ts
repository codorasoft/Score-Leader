import { NEW_CLOCK, type MatchClock } from './clock.ts'
import type { Action, Command, MatchSetup } from './types.ts'

/** A goal, card or swap. One that was undone stays here, marked, and counts for nothing. */
export type MatchEvent = Extract<Command, { type: 'goal' | 'card' | 'swap' }> & { undone: boolean }

export interface MatchState {
  clock: MatchClock
  /** In the order they were recorded. */
  events: MatchEvent[]
  /** Goals that count, per team id. */
  score: Readonly<Record<string, number>>
  /** Who is on which team now, by player id. */
  lineup: Readonly<Record<string, string>>
}

/**
 * The state of a match is its setup and its commands, and nothing else is saved. Replaying is safe with a command that
 * comes twice, such as one that is both in the server's history and still on the phone.
 *
 * It is lenient on purpose: whether a goal is allowed is asked before it is recorded (refusal) and decided by the server.
 * Replaying must not drop what one of them has accepted.
 */
export function replay(setup: MatchSetup, commands: readonly Command[]): MatchState {
  const seen = new Set<string>()
  let clock = NEW_CLOCK
  const events: MatchEvent[] = []
  for (const command of commands) {
    if (seen.has(command.commandId)) continue
    seen.add(command.commandId)
    switch (command.type) {
      case 'clock_start':
        if (clock.status !== 'running') {
          clock = { ...clock, status: 'running', startedAt: Date.parse(command.occurredAt) }
        }
        break
      case 'clock_pause':
        // The time the referee saw on the pause button counts, so a replay can't come to another one.
        if (clock.status === 'running') {
          clock = { ...clock, status: 'paused', startedAt: null, elapsedSeconds: command.clock.elapsedSeconds }
        }
        break
      case 'undo': {
        const target = events.findIndex((event) => event.commandId === command.payload.targetCommandId)
        const event = events[target]
        if (event) events[target] = { ...event, undone: true }
        break
      }
      // No default: a command type of a newer app version is kept in the log and changes nothing here.
      case 'goal':
      case 'card':
      case 'swap':
        events.push({ ...command, undone: false })
    }
  }

  const score: Record<string, number> = { [setup.team1Id]: 0, [setup.team2Id]: 0 }
  const lineup: Record<string, string> = { ...setup.lineup }
  for (const event of events) {
    if (event.undone) continue
    if (event.type === 'goal') {
      score[event.payload.teamId] = (score[event.payload.teamId] ?? 0) + 1
    } else if (event.type === 'swap') {
      const { a, b } = event.payload
      lineup[a.playerId] = b.teamId
      lineup[b.playerId] = a.teamId
    }
  }
  return { clock, events, score, lineup }
}

/** Only the last event can be undone, as in the web app. An assist goes with its goal: they are one command. */
export const lastUndoable = (state: MatchState): MatchEvent | null =>
  state.events.findLast((event) => !event.undone) ?? null

export type Refusal =
  | 'already_running' | 'not_running' | 'clock_not_started' | 'feature_off'
  | 'wrong_player' | 'wrong_team' | 'wrong_assist' | 'same_team' | 'nothing_to_undo'

/** Why this can't be recorded now, or null. Asked before a command is saved, and never of a saved one. */
export function refusal(setup: MatchSetup, state: MatchState, action: Action): Refusal | null {
  const playing = [setup.team1Id, setup.team2Id]
  const teamOf = (playerId: string) => state.lineup[playerId]
  const isPlaying = (playerId: string) => playing.includes(teamOf(playerId) ?? '')

  switch (action.type) {
    case 'clock_start':
      return state.clock.status === 'running' ? 'already_running' : null
    case 'clock_pause':
      return state.clock.status === 'running' ? null : 'not_running'
    case 'goal': {
      const { scorerId, assistId, teamId, ownGoal } = action.payload
      // A paused clock is still mid-match, so events can be recorded then.
      if (state.clock.status === 'stopped') return 'clock_not_started'
      if (!isPlaying(scorerId)) return 'wrong_player'
      if (!playing.includes(teamId) || (teamOf(scorerId) === teamId) === ownGoal) return 'wrong_team'
      if (assistId !== null && (ownGoal || assistId === scorerId || !isPlaying(assistId))) return 'wrong_assist'
      return null
    }
    case 'card': {
      const { playerId, teamId } = action.payload
      if (!setup.features.cards) return 'feature_off'
      if (state.clock.status === 'stopped') return 'clock_not_started'
      if (!isPlaying(playerId)) return 'wrong_player'
      return teamOf(playerId) === teamId ? null : 'wrong_team'
    }
    case 'swap': {
      const { a, b } = action.payload
      if (!setup.features.swaps) return 'feature_off'
      if (teamOf(a.playerId) === undefined || teamOf(b.playerId) === undefined) return 'wrong_player'
      if (teamOf(a.playerId) !== a.teamId || teamOf(b.playerId) !== b.teamId) return 'wrong_team'
      return a.teamId === b.teamId ? 'same_team' : null
    }
    case 'undo':
      return lastUndoable(state)?.commandId === action.payload.targetCommandId ? null : 'nothing_to_undo'
  }
}
