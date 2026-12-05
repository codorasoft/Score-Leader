import type { OutboxOp, Origin } from './outbox'

type Row = Record<string, unknown>
type Read = (table: string, columns: string, ids: string[]) => Promise<Row[]>

// Whose league each change is in, asked from the server: the row it points at gives the league, and
// the security rules show a league only to its owner (and the superadmin), with the owner's id.
// Changes it can't place are left out: someone else's, or their match is gone.
export async function originsOf(ops: OutboxOp[], read: Read): Promise<Map<string, Origin>> {
  const matchOfNewEvent = new Map(ops.flatMap((op) =>
    op.kind === 'insert' && op.table === 'match_events' ? [[op.row.id, op.row.match_id] as const] : []))

  const target = (op: OutboxOp): [table: string, id: unknown] => {
    if (op.kind === 'insert') return ['matches', op.row.match_id]
    if (op.table === 'team_players') return ['teams', op.match.team_id]
    if (op.table === 'matches') return ['matches', op.match.id]
    // An undo names only the event, which may itself still be waiting here
    const id = op.match.id ?? op.match.related_event_id
    return matchOfNewEvent.has(id) ? ['matches', matchOfNewEvent.get(id)] : ['match_events', id]
  }

  const wanted = new Map<string, Set<string>>()
  for (const op of ops) {
    const [table, id] = target(op)
    if (typeof id === 'string') wanted.set(table, (wanted.get(table) ?? new Set()).add(id))
  }
  const leagueOf = new Map<string, unknown>()
  for (const [table, ids] of wanted) {
    for (const row of await read(table, 'id, league_id', [...ids])) leagueOf.set(`${table} ${row.id}`, row.league_id)
  }
  const leagueIds = [...new Set(leagueOf.values())] as string[]
  const leagues = leagueIds.length > 0 ? await read('leagues', 'id, owner_id', leagueIds) : []
  const origins = new Map(leagues.map((l) => [l.id, { owner: l.owner_id, league: l.id } as Origin]))

  // One action is one account's, even where an undone event is no longer there to ask about
  const byId = new Map(ops.map((op) => [op.id, op]))
  const action = (op: OutboxOp): string => {
    const parent = op.dependsOn && byId.get(op.dependsOn)
    return parent ? action(parent) : op.dependsOn ?? op.id
  }
  const found = new Map<string, Origin>()
  for (const op of ops) {
    const origin = origins.get(leagueOf.get(target(op).join(' ')))
    if (origin) found.set(action(op), origin)
  }
  return new Map(ops.flatMap((op) => {
    const origin = found.get(action(op))
    return origin ? [[op.id, origin] as const] : []
  }))
}
