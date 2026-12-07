import type { MatchState } from './match.ts'
import type { Action } from './types.ts'

/** A goal by this player, for the team he is in now. Null when he is in no team. */
export function goalAction(state: MatchState, scorerId: string, assistId?: string): Action | null {
  const teamId = state.lineup[scorerId]
  return teamId ? { type: 'goal', payload: { playerId: scorerId, teamId, ...(assistId && { assistId }) } } : null
}

/**
 * An own goal by this player. teamId is his own team at the tap; the goal counts for the other one (sync design, pull request #92).
 * Null when he is in no team. Whether he is playing is for the recorder to decide.
 */
export function ownGoalAction(state: MatchState, playerId: string): Action | null {
  const teamId = state.lineup[playerId]
  return teamId ? { type: 'own_goal', payload: { playerId, teamId } } : null
}

/**
 * A card for this player, for the team he is in now. Minutes only with a red card, as the web's card dialog asks them.
 * suspensionStartedAt, also only with red, is the server time of the confirm: the suspension starts then, as on the web,
 * however long the questions took. The card's own moment stays the tap on Card.
 * Null when he is in no team. Whether he is playing, and whether the league has cards, is for the recorder to decide.
 */
export function cardAction(
  state: MatchState, playerId: string, card: 'yellow' | 'red', suspensionMinutes?: 2 | 3, suspensionStartedAt?: string,
): Action | null {
  const teamId = state.lineup[playerId]
  if (!teamId) return null
  const red = card === 'red'
  return {
    type: 'card',
    payload: { playerId, teamId, card, ...(red && suspensionMinutes && { suspensionMinutes }), ...(red && suspensionStartedAt && { suspensionStartedAt }) },
  }
}
