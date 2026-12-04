import { NEW_CLOCK, type MatchClock } from './clock.ts'
import type { Action, Command, MatchSetup } from './types.ts'

/** A goal, card or swap. One that was undone stays here, marked, and counts for nothing. */
export type MatchEvent = Extract<Command, { type: 'goal' | 'own_goal' | 'card' | 'swap' }> & {
  /** The team a goal counts for, or that the player was in. Null for a swap. A later swap does not change it. */
  teamId: string | null
  undone: boolean
}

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
 * What can't have happened changes nothing, for example a goal of a player whose swap into the team was refused: the server
 * turns it down as well. Whether the clock runs or the league has cards is asked before recording (refusal) and not here.
 */
export function replay(setup: MatchSetup, commands: readonly Command[]): MatchState {
  const seen = new Set<string>()
  const playing = [setup.team1Id, setup.team2Id]
  const lineup: Record<string, string> = { ...setup.lineup }
  const events: MatchEvent[] = []
  let clock = NEW_CLOCK

  /** Player a goes from one team to the other, and b the opposite way. False when one of them is not there. */
  const changePlaces = (a: string, from: string, b: string, to: string): boolean => {
    if (lineup[a] !== from || lineup[b] !== to) return false
    lineup[a] = to
    lineup[b] = from
    return true
  }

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
      case 'goal':
      case 'own_goal':
      case 'card': {
        const team = lineup[command.payload.playerId]
        if (team === undefined || !playing.includes(team)) break
        const teamId = command.type === 'own_goal' ? otherTeam(setup, team) : team
        events.push({ ...command, teamId, undone: false })
        break
      }
      case 'swap': {
        const { playerA, teamA, playerB, teamB } = command.payload
        if (changePlaces(playerA, teamA, playerB, teamB)) events.push({ ...command, teamId: null, undone: false })
        break
      }
      case 'undo': {
        const index = events.findIndex((event) => event.commandId === command.payload.target)
        const event = events[index]
        if (!event || event.undone) break
        if (event.type === 'swap') {
          const { playerA, teamA, playerB, teamB } = event.payload
          // A later swap moved one of them on: that one has to be undone first
          if (!changePlaces(playerA, teamB, playerB, teamA)) break
        }
        events[index] = { ...event, undone: true }
      }
      // No default: a command type of a newer app version stays in the log and changes nothing here.
    }
  }

  const goalsOf = (teamId: string) =>
    events.filter((event) => !event.undone && event.teamId === teamId && (event.type === 'goal' || event.type === 'own_goal')).length
  return { clock, events, lineup, score: Object.fromEntries(playing.map((teamId) => [teamId, goalsOf(teamId)])) }
}

const otherTeam = (setup: MatchSetup, teamId: string): string => teamId === setup.team1Id ? setup.team2Id : setup.team1Id

/** Only the last event can be undone, as in the web app. An assist goes with its goal: they are one command. */
export const lastUndoable = (state: MatchState): MatchEvent | null =>
  state.events.findLast((event) => !event.undone) ?? null

/** Named as in the sync design where the server would refuse for the same reason. */
export type Refusal =
  | 'already_running' | 'clock_not_running' | 'feature_off' | 'player_not_playing' | 'assist_not_possible' | 'swap_outdated' | 'nothing_to_undo'

/** Why this can't be recorded now, or null. Asked before a command is saved, and never of a saved one. */
export function refusal(setup: MatchSetup, state: MatchState, action: Action): Refusal | null {
  const { clock, lineup } = state
  const isPlaying = (playerId: string) => lineup[playerId] === setup.team1Id || lineup[playerId] === setup.team2Id

  switch (action.type) {
    case 'clock_start':
      return clock.status === 'running' ? 'already_running' : null
    case 'clock_pause':
      return clock.status === 'running' ? null : 'clock_not_running'
    case 'goal':
    case 'own_goal':
    case 'card': {
      if (action.type === 'card' && !setup.features.cards) return 'feature_off'
      // A paused clock is still mid-match, so events can be recorded then.
      if (clock.status === 'stopped') return 'clock_not_running'
      const { playerId } = action.payload
      if (!isPlaying(playerId)) return 'player_not_playing'
      const assistId = action.type === 'goal' ? action.payload.assistId : undefined
      if (assistId === undefined) return null
      return assistId !== playerId && lineup[assistId] === lineup[playerId] ? null : 'assist_not_possible'
    }
    case 'swap': {
      const { playerA, teamA, playerB, teamB } = action.payload
      if (!setup.features.swaps) return 'feature_off'
      return teamA !== teamB && lineup[playerA] === teamA && lineup[playerB] === teamB ? null : 'swap_outdated'
    }
    case 'undo':
      return lastUndoable(state)?.commandId === action.payload.target ? null : 'nothing_to_undo'
  }
}
