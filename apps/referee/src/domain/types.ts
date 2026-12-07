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

/**
 * What the referee did: the `type` and `payload` of a command, as in the sync design (pull request #92).
 * teamId is the team the player was in at the tap, also for an own goal. It is kept because a later swap makes it impossible to find out.
 */
export type Action =
  | { type: 'clock_start'; payload: Record<string, never> }
  | { type: 'clock_pause'; payload: Record<string, never> }
  | { type: 'goal'; payload: { playerId: string; teamId: string; assistId?: string } }
  | { type: 'own_goal'; payload: { playerId: string; teamId: string } }
  /**
   * suspensionStartedAt: server time (ISO 8601) of the confirm of a red card, when its suspension starts, as the web's
   * `suspension_started_at`. Commands saved before it existed have none: their suspension counts from `occurredAt`.
   */
  | { type: 'card'; payload: { playerId: string; teamId: string; card: 'yellow' | 'red'; suspensionMinutes?: 2 | 3; suspensionStartedAt?: string } }
  /** Two players of different teams change places. teamA and teamB are the teams they leave. */
  | { type: 'swap'; payload: { playerA: string; teamA: string; playerB: string; teamB: string } }
  /** The command it takes back. The event a command makes has the same id. */
  | { type: 'undo'; payload: { target: string } }

/** The moment something happened, read when the referee first taps and not once the player is chosen. */
export interface Moment {
  /** Made at the first tap too, so a double tap on the last button is the same command and not a second goal. */
  commandId: string
  /** Server time, ISO 8601. */
  occurredAt: string
  clock: { period: number; elapsedSeconds: number }
}

/** What will be sent, exactly as it is kept on the phone: a saved command is never rewritten. The server decides what becomes of it. */
export type Command = Action & Moment & {
  /** The format of this command. A queue can be older than the app that sends it. */
  v: 1
  matchId: string
  leagueId: string
  deviceId: string
  /** The server gives one device at a time the right to record a match. A later grant has a higher number. */
  leaseEpoch: number
  /** The order on this phone, per match. Nothing else follows from it. */
  seq: number
}

export type Decision = { status: 'accepted' } | { status: 'refused'; reason: string }

export type Answer = { commandId: string } & (
  | Decision
  /** Decided before, and that decision counts. */
  | { status: 'duplicate'; original: Decision }
  /** Nothing is decided: it stays and is sent again later. */
  | { status: 'deferred'; reason: string }
)
