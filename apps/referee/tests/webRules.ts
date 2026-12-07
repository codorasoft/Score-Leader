import { registerHooks } from 'node:module'

// The web app's own files, loaded as they are. Its imports have no file ending, which Vite adds and Node does not.
// Only a relative import whose last part has no dot gets one: packages/core writes its endings out (`./types.ts`).
registerHooks({
  resolve: (specifier, context, next) =>
    next(/^\.{1,2}\/(?:[^/]*\/)*[^./]+$/.test(specifier) && context.parentURL?.includes('/src/') && !context.parentURL.includes('/apps/')
      ? `${specifier}.ts`
      : specifier, context),
})

const load = (file: string): Promise<unknown> => import(new URL(`../../../src/${file}`, import.meta.url).href)

/** Only what the comparison uses, so the web app's code is not type-checked with this project's settings. */
export interface WebEvent {
  id: string
  event_type: string
  player_id: string
  team_id: string
  related_event_id: string | null
  elapsed_seconds: number
  suspension_minutes: number | null
  suspension_started_at: string | null
}
export interface WebState {
  match: { id: string; team1_id: string; team2_id: string; period: number; team1_score: number; team2_score: number }
  events: WebEvent[]
  teamPlayers: { team_id: string; player_id: string }[]
}
type Ops = { opaque: never }[]
type Common = { match: WebState['match']; clock: { elapsed_seconds: number; minute: number }; newId: () => string; now: string }

export const { goalOps, ownGoalOps, cardOps, swapOps, undoOps } = await load('utils/pitchOps.ts') as {
  goalOps: (p: Common & { scorerId: string; scorerTeamId: string; assisterId: string | null; assisterTeamId: string | null }) => Ops
  ownGoalOps: (p: Common & { playerId: string; creditedTeamId: string }) => Ops
  cardOps: (p: Common & { playerId: string; teamId: string; cardType: string; suspensionMinutes: number | null }) => Ops
  swapOps: (p: Common & { p1: { id: string; teamId: string }; p2: { id: string; teamId: string } }) => Ops
  undoOps: (p: { match: WebState['match']; event: WebEvent; events: WebEvent[]; newId: () => string }) => Ops
}
export const { overlayPending } = await load('lib/outboxOverlay.ts') as { overlayPending: (ops: Ops, state: WebState) => WebState }
export const { findLastUndoable, scoreFromGoals } = await load('utils/matchEdit.ts') as {
  findLastUndoable: (events: WebEvent[]) => WebEvent | null
  scoreFromGoals: (match: WebState['match'], events: WebEvent[]) => { team1_score: number; team2_score: number }
}
export const { matchElapsed } = await load('utils/homeStatus.ts') as {
  matchElapsed: (match: { timer_status: string; timer_started_at: string | null; timer_elapsed_seconds: number }, now: number) => number
}
export const { formatDuration } = await load('utils/matchClock.ts') as { formatDuration: (seconds: number) => string }
export const { TEAM_COLORS, teamStyle } = await load('lib/teamColors.ts') as {
  TEAM_COLORS: readonly string[]
  teamStyle: (color: string) => { hex: string }
}
