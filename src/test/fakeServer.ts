// A small stand-in for the Supabase server behind the real client: it answers fetch, knows who is
// asking from the request's token, and applies the security rules the pitch outbox meets
// (supabase/migrations/20261006000002_tenancy_policies.sql): everyone reads an available league,
// only its owner writes, an insert into someone else's league is refused (42501), and an update or
// delete there matches no rows and reports no error.

type Row = Record<string, unknown>
export interface Call { method: string; table: string; user: string | null; body: Row | null; query: string }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

export const tokenOf = (user: string) => `token-${user}`

export const sessionOf = (user: string, expiresIn = 3600) => ({
  access_token: tokenOf(user), refresh_token: `refresh-${user}`, token_type: 'bearer', expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn, user: { id: user, aud: 'authenticated', email: `${user}@example.com` },
})

export function createFakeServer(tables: Record<string, Row[]>, accounts: Record<string, { disabled?: boolean }>) {
  const server = {
    tables, accounts,
    // Every table request that reached the server, in order
    calls: [] as Call[],
    online: true,
    // Runs before a table request is applied; a Response answers it instead
    before: null as null | ((call: Call) => Response | void | Promise<Response | void>),
    // The change is applied but its answer never arrives
    loseNextAnswer: false,
    writes: () => server.calls.filter((c) => c.method !== 'GET'),
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      if (!server.online) throw new TypeError('Failed to fetch')
      const url = new URL(String(input))
      const body = init.body ? JSON.parse(String(init.body)) as Row : null
      if (url.pathname.startsWith('/auth/v1/')) return auth(url, body)
      const headers = new Headers(init.headers)
      const token = headers.get('authorization')?.replace('Bearer ', '') ?? ''
      const call: Call = {
        method: init.method ?? 'GET', table: url.pathname.split('/').pop()!, body, query: url.search,
        user: Object.keys(accounts).find((user) => tokenOf(user) === token) ?? null,
      }
      server.calls.push(call)
      const answer = (await server.before?.(call)) || rest(call, url, headers)
      if (server.loseNextAnswer && call.method !== 'GET') {
        server.loseNextAnswer = false
        throw new TypeError('Failed to fetch')
      }
      return answer
    },
  }

  const auth = (url: URL, body: Row | null) => {
    if (url.pathname.endsWith('/logout')) return json(204, null)
    const user = url.searchParams.get('grant_type') === 'password'
      ? String(body?.email).split('@')[0]
      : String(body?.refresh_token).replace('refresh-', '')
    return user in accounts ? json(200, sessionOf(user)) : json(400, { message: 'invalid' })
  }

  const league = (row: Row, table: string) => tables.leagues.find((l) => l.id === (table === 'leagues' ? row.id : row.league_id))
  const owns = (user: string | null, row: Row, table: string) =>
    !!user && !accounts[user].disabled && league(row, table)?.owner_id === user
  const reads = (user: string | null, row: Row, table: string) => table === 'leagues'
    ? row.owner_id === user
    : owns(user, row, table) || !accounts[String(league(row, table)?.owner_id)]?.disabled

  const rest = ({ method, table, user, body }: Call, url: URL, headers: Headers): Response => {
    if (table === 'league_directory') {
      const rows: Row[] = tables.leagues.map((l) => ({ ...l, is_available: !accounts[String(l.owner_id)].disabled }))
      return json(200, rows.filter(filterOf(url)))
    }
    const all = tables[table]
    const parent = table === 'match_events' ? tables.matches.find((m) => m.id === body?.match_id) : undefined
    if (method === 'POST') {
      const row: Row = { ...body, league_id: parent?.league_id }
      if (!owns(user, row, table)) return json(403, { code: '42501', message: 'new row violates row-level security policy' })
      if (all.some((r) => r.id === row.id)) return json(409, { code: '23505', message: 'duplicate key value' })
      all.push(row)
      return json(201, null)
    }
    const visible = all.filter((r) => reads(user, r, table)).filter(filterOf(url))
    if (method === 'GET') return json(200, visible)
    const hit = visible.filter((r) => owns(user, r, table))
    if (method === 'PATCH') hit.forEach((r) => Object.assign(r, body))
    else tables[table] = all.filter((r) => !hit.includes(r))
    const counted = headers.get('prefer')?.includes('count=exact')
    return json(204, null, counted ? { 'content-range': `*/${hit.length}` } : {})
  }

  const filterOf = (url: URL) => (row: Row) => [...url.searchParams].every(([col, test]) => {
    if (col === 'select' || col === 'columns') return true
    if (test.startsWith('in.')) return test.slice(4, -1).split(',').map((v) => v.replace(/"/g, '')).includes(String(row[col]))
    return String(row[col]) === test.replace('eq.', '')
  })

  return server
}

export type FakeServer = ReturnType<typeof createFakeServer>
