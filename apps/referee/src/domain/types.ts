export type TeamColor = 'green' | 'blue' | 'yellow' | 'orange' | 'purple' | 'white'

export interface Team {
  id: string
  color: TeamColor
}

export interface Player {
  id: string
  name: string
}

/** What a match starts from. It does not change during the match: everything that happens is in the commands. */
export interface MatchSetup {
  matchId: string
  leagueId: string
  number: number
  /** All the booking's teams. A swap can bring in a player of a team that is waiting. */
  teams: Team[]
  team1Id: string
  team2Id: string
  players: Player[]
  /** Who was on which team when the match started, by player id. */
  lineup: Readonly<Record<string, string>>
  periodMinutes: number
  features: { cards: boolean; swaps: boolean }
}

/** What the referee did. These become the `type` and `payload` of a command. */
export type Action =
  | { type: 'clock_start'; payload: Record<string, never> }
  | { type: 'clock_pause'; payload: Record<string, never> }
  /** teamId is the team the goal counts for, also for an own goal (then the player is in the other team). */
  | { type: 'goal'; payload: { teamId: string; scorerId: string; assistId: string | null; ownGoal: boolean } }
  | { type: 'card'; payload: { teamId: string; playerId: string; card: 'yellow' | 'red'; suspensionMinutes: 2 | 3 | null } }
  /** Two players of different teams change places. teamId is the team each one leaves. */
  | { type: 'swap'; payload: { a: { playerId: string; teamId: string }; b: { playerId: string; teamId: string } } }
  | { type: 'undo'; payload: { targetCommandId: string } }

/** The moment something happened, read when the referee first taps and not once the player is chosen. */
export interface Moment {
  /** Made at the first tap too, so a double tap on the last button is the same command and not a second goal. */
  commandId: string
  /** Server time, ISO 8601. */
  occurredAt: string
  clock: { period: number; elapsedSeconds: number }
}

/** What will be sent, exactly as it is kept on the phone. The server decides what becomes of it. */
export type Command = Action & Moment & {
  matchId: string
  leagueId: string
  deviceId: string
  /** The server gives one device at a time the right to record a match. A later grant has a higher number. */
  leaseEpoch: number
  /** 1, 2, 3… per match and device, without gaps. */
  seq: number
}

export type Answer =
  | { commandId: string; result: 'accepted' | 'duplicate' }
  | { commandId: string; result: 'refused'; reason: string }
