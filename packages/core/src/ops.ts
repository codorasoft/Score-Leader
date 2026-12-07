// The database changes a match-screen action makes (see pitchOps.ts). The web app's outbox (src/lib/outbox.ts) sends
// them, keeps them on the phone when there is no signal, and re-exports these types; this is their one definition.

type Row = Record<string, unknown>

// Whose change it is, and in which league. Only the league's owner can change it (the security
// rules), and a league never gets another owner, so the league on the screen says who that is: at
// once, offline, with an expired login, and even just after another tab signed in as someone else.
export interface Origin { owner?: string; league?: string; about?: About }

// What the match screen knew when the change was made. If the server refuses it, the coach is told
// which one it was with this: by then the match or the player may be gone.
export interface About {
  match: string
  number: number
  at: string
  // Of the players in it, by id
  names: Record<string, string>
  // The event an undo takes back
  undone?: Row
}

// Without an owner: saved by an app version from before changes had one (see claim)
export type OutboxOp = (
  | { id: string; kind: 'insert'; table: string; row: Row }
  | { id: string; kind: 'update'; table: string; values: Row; match: Row }
  | { id: string; kind: 'delete'; table: string; match: Row }
) & { dependsOn?: string } & Origin
