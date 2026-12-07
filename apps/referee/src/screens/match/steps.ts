import { formatDuration, splitAddedTime } from '../../domain/clock.ts'
import type { MatchEvent, MatchState } from '../../domain/match.ts'
import type { MatchSetup, Moment, Player, Team } from '../../domain/types.ts'
import type { Translate } from '../../i18n/translate.ts'

/**
 * What the match screen asks, and the rules behind its questions. No React here, so all of it is tested without a phone.
 * One thing is asked at a time, on the whole screen: the players fit on a small phone, and there is nothing else to hit by mistake.
 */
export type Step =
  | { kind: 'match' }
  | { kind: 'scorer'; moment: Moment }
  | { kind: 'assist'; moment: Moment; scorerId: string }
  | { kind: 'ownGoal'; moment: Moment }
  | { kind: 'undo'; event: MatchEvent }
  | { kind: 'measurements' }
  | { kind: 'cardWho'; moment: Moment }
  | { kind: 'cardType'; moment: Moment; playerId: string }
  | { kind: 'cardMinutes'; moment: Moment; playerId: string }
  | { kind: 'swap'; moment: Moment }
  | { kind: 'swapWith'; moment: Moment; firstId: string }

export const MATCH: Step = { kind: 'match' }

/**
 * The phone's Back goes one question back before it leaves the match: from the assist or the own goal to "Who scored?",
 * from the card's colour to its player and from its minutes to its colour, from the second player of a swap to the first,
 * always with the same moment.
 */
export function backFrom(step: Step): Step {
  if (step.kind === 'assist' || step.kind === 'ownGoal') return { kind: 'scorer', moment: step.moment }
  if (step.kind === 'cardType') return { kind: 'cardWho', moment: step.moment }
  if (step.kind === 'cardMinutes') return { kind: 'cardType', moment: step.moment, playerId: step.playerId }
  if (step.kind === 'swapWith') return { kind: 'swap', moment: step.moment }
  return MATCH
}

/** The two teams on the pitch, team 1 first: at the right in Arabic. */
export const playing = (setup: MatchSetup): Team[] =>
  [setup.team1Id, setup.team2Id].flatMap((id) => setup.teams.filter((team) => team.id === id))

/** Own goal is offered only when somebody is on the pitch to score it, as in the web app. */
export const canOwnGoal = (setup: MatchSetup, state: MatchState): boolean =>
  playing(setup).some((team) => setup.players.some((player) => state.lineup[player.id] === team.id))

/** The players on the pitch by team, or only those who can have passed the ball to the scorer. */
export const playerChoices = (setup: MatchSetup, state: MatchState, teammatesOf?: string): { team: Team; players: Player[] }[] =>
  playing(setup)
    .filter((team) => !teammatesOf || state.lineup[teammatesOf] === team.id)
    .map((team) => ({
      team,
      players: setup.players.filter((player) => state.lineup[player.id] === team.id && player.id !== teammatesOf),
    }))

/**
 * The players a swap offers, by team, as the web app's swap dialog: every team of the booking, the waiting ones too, in the setup's order.
 * Once the first player is chosen, only the other teams: the web app greys out his own team (SwapDialog.tsx), this app leaves it out.
 * Teams with nobody to offer are left out.
 */
export const swapChoices = (setup: MatchSetup, state: MatchState, firstId?: string): { team: Team; players: Player[] }[] =>
  setup.teams
    .filter((team) => !firstId || state.lineup[firstId] !== team.id)
    .map((team) => ({ team, players: setup.players.filter((player) => state.lineup[player.id] === team.id) }))
    .filter(({ players }) => players.length > 0)

export const nameFinder = (setup: MatchSetup) => (id: string): string => setup.players.find((player) => player.id === id)?.name ?? '?'

/** One event in words: the Undo button, its question, and the timeline. */
export function describe(event: MatchEvent, t: Translate, nameOf: (id: string) => string): string {
  if (event.type === 'goal') return t('match.undoGoal', { name: nameOf(event.payload.playerId) })
  if (event.type === 'own_goal') return t('match.undoOwnGoal', { name: nameOf(event.payload.playerId) })
  if (event.type === 'card') return t(event.payload.card === 'red' ? 'match.undoRed' : 'match.undoYellow', { name: nameOf(event.payload.playerId) })
  return t('match.undoSwap', { a: nameOf(event.payload.playerA), b: nameOf(event.payload.playerB) })
}

/** A time keeps its order inside Arabic text, with the plus sign in front. */
export const leftToRight = (text: string) => `⁦${text}⁩`

/** The timeline's lines: what was not undone, its time with added time, the team's colour and the assist. */
export const timelineEntries = (setup: MatchSetup, state: MatchState) =>
  state.events
    .filter((event) => !event.undone)
    .map((event) => {
      const { regular, added } = splitAddedTime(event.clock.elapsedSeconds, setup.periodMinutes * 60)
      return {
        event,
        time: leftToRight(formatDuration(regular) + (added > 0 ? ` +${formatDuration(added)}` : '')),
        team: setup.teams.find(({ id }) => id === event.teamId),
        assistId: event.type === 'goal' ? event.payload.assistId : undefined,
      }
    })
