// The pitch outbox (src/lib/pitchOutbox.ts) with the real Supabase client against a real Supabase
// server on this computer: real logins, tokens, security rules, triggers and row counts. Not part of
// `npm test`, which needs no server; what it found is covered there with a fake one.
//
// It creates accounts and leagues and changes them, so it runs only against this computer. Start a
// local stack of its own (a copy of supabase/ with another project_id and free ports; an account
// info@codorasoft.com must exist before 20261006000001_tenancy_schema.sql runs), then:
//   node scripts/outboxRealServer.mjs <API URL> <anon key> <service role key> [test name]

const LOCAL = ['127.0.0.1', 'localhost']
function localOnly(address) {
  const url = new URL(address ?? 'missing:')
  if (!LOCAL.includes(url.hostname) || !url.port) throw new Error(`Only for a Supabase server on this computer, not ${address}`)
  return url.origin
}

if (!process.env.VITEST) {
  const [url, anon, service, name] = process.argv.slice(2)
  Object.assign(process.env, { OUTBOX_URL: localOnly(url), OUTBOX_ANON: anon, OUTBOX_SERVICE: service })
  const { startVitest } = await import('vitest/node')
  const vitest = await startVitest('test', [], { include: ['scripts/outboxRealServer.mjs'], watch: false, testTimeout: 60_000, testNamePattern: name, reporters: ['verbose'] })
  await vitest.close()
} else {
  const { createClient } = await import('@supabase/supabase-js')
  const { goalOps, swapOps, undoOps } = await import('../src/utils/pitchOps')
  const SERVER = localOnly(process.env.OUTBOX_URL)
  const KEY = 'scoreleader.outbox'
  const AUTH_KEY = `sb-${new URL(SERVER).hostname.split('.')[0]}-auth-token`
  const newId = () => crypto.randomUUID()
  const realFetch = globalThis.fetch

  // ===== The server: two coaches with a league each

  const admin = createClient(SERVER, process.env.OUTBOX_SERVICE, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'service' }, global: { fetch: realFetch } })
  const ok = async (query) => {
    const { data, error } = await query
    if (error) throw new Error(JSON.stringify(error) + error.message)
    return data
  }

  async function newCoach(name) {
    const email = `${name}-${newId().slice(0, 8)}@test.invalid`
    const { user } = await ok(admin.auth.admin.createUser({ email, password: 'password-1', email_confirm: true }))
    await ok(admin.from('admin_profiles').insert({ user_id: user.id, role: 'admin', email, display_name: name, max_leagues: 3, features: ['cards', 'swaps'] }))
    const l = { email, owner: user.id, league: newId(), players: [newId(), newId(), newId()], teams: [newId(), newId(), newId()], session: newId(), match: newId() }
    await ok(admin.from('leagues').insert({ id: l.league, owner_id: user.id, name, slug: `l-${newId().slice(0, 8)}` }))
    await ok(admin.from('players').insert(l.players.map((id, i) => ({ id, name: `${name} ${i}`, skill_rating: 3, position: 'MID', league_id: l.league }))))
    await ok(admin.from('sessions').insert({ id: l.session, date: '2026-12-01', league_id: l.league, status: 'active', share_token: newId() }))
    await ok(admin.from('teams').insert(l.teams.map((id, i) => ({ id, session_id: l.session, color: ['green', 'blue', 'yellow'][i] }))))
    await ok(admin.from('team_players').insert(l.teams.map((team_id, i) => ({ team_id, player_id: l.players[i] }))))
    await ok(admin.from('matches').insert({
      id: l.match, session_id: l.session, match_number: 1, period: 1, team1_id: l.teams[0], team2_id: l.teams[1],
      queue: [l.teams[2]], waiting_team_id: l.teams[2], status: 'active',
    }))
    return l
  }
  const match = (coach) => ok(admin.from('matches').select('*').eq('id', coach.match).single())
  const eventIds = async (coach) => (await ok(admin.from('match_events').select('id').eq('match_id', coach.match))).map((e) => e.id)
  const teamOf = async (player) => (await ok(admin.from('team_players').select('team_id').eq('player_id', player))).map((r) => r.team_id)
  const disable = (coach, is_disabled) => ok(admin.from('admin_profiles').update({ is_disabled }).eq('user_id', coach.owner))

  // ===== The phone: tabs of one browser, with a network that can fail

  let ann, ben, online, writes, net
  const of = (coach) => ({ owner: coach.owner, league: coach.league })
  const goOnline = (on) => { online.mockReturnValue(on); net.online = on }
  const nextTask = () => new Promise((r) => setTimeout(r, 0))
  const tabs = []

  beforeEach(async () => {
    localStorage.clear()
    ;[ann, ben] = await Promise.all([newCoach('ann'), newCoach('ben')])
    net = { online: true, loseNextAnswer: false, before: null }
    writes = []
    vi.stubGlobal('fetch', async (input, init = {}) => {
      const url = new URL(String(input))
      if (url.origin !== SERVER) throw new Error(`not the local server: ${url}`)
      const request = {
        method: init.method ?? 'GET', path: url.pathname, body: init.body ? JSON.parse(init.body) : null,
        user: (() => { try { return JSON.parse(atob(new Headers(init.headers).get('authorization').split('.')[1])).sub } catch { return null } })(),
      }
      if (!net.online) throw new TypeError('Failed to fetch')
      await net.before?.(request)
      const answer = await realFetch(input, init)
      if (url.pathname.startsWith('/rest/') && request.method !== 'GET') {
        writes.push({ ...request, status: answer.status, rows: answer.headers.get('content-range') })
        if (net.loseNextAnswer) { net.loseNextAnswer = false; throw new TypeError('Failed to fetch') }
      }
      return answer
    })
    // Tabs share only localStorage here, the worst case: no message says the account has changed
    vi.stubGlobal('BroadcastChannel', undefined)
    vi.stubEnv('VITE_SUPABASE_URL', SERVER)
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', process.env.OUTBOX_ANON)
    online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  })

  afterEach(async () => {
    await nextTask()
    goOnline(true)
    net.before = null
    localStorage.clear()
    for (const tab of tabs.splice(0)) await tab.close()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  async function openTab() {
    vi.resetModules()
    const interval = vi.spyOn(globalThis, 'setInterval')
    const { outbox } = await import('../src/lib/pitchOutbox')
    const { supabase } = await import('../src/lib/supabase')
    const timers = interval.mock.results.map((r) => r.value)
    interval.mockRestore()
    tabs.push({ close: async () => { timers.forEach((id) => clearInterval(id)); await supabase.auth.stopAutoRefresh(); await outbox.flush() } })
    await supabase.auth.getSession()
    return {
      outbox, supabase,
      signIn: async (coach) => {
        const { error } = await supabase.auth.signInWithPassword({ email: coach.email, password: 'password-1' })
        if (error) throw error
        await nextTask()
      },
      signOut: async () => { await supabase.auth.signOut({ scope: 'local' }) },
    }
  }
  const saved = () => JSON.parse(localStorage.getItem(KEY) ?? '[]')

  // ===== What the match screen records

  const common = (coach, scores = {}) => ({
    match: { id: coach.match, team1_id: coach.teams[0], period: 1, team1_score: 0, team2_score: 0, ...scores },
    clock: { elapsed_seconds: 65, minute: 1 }, newId, now: new Date().toISOString(),
  })
  const goal = (coach, before = 0, by = coach.players[0]) =>
    goalOps({ ...common(coach, { team1_score: before }), scorerId: by, scorerTeamId: coach.teams[0] })
  const swap = (coach) => swapOps({ ...common(coach), p1: { id: coach.players[0], teamId: coach.teams[0] }, p2: { id: coach.players[1], teamId: coach.teams[1] } })
  const undo = (coach, goalOp, score) => undoOps({ match: common(coach, { team1_score: score }).match, event: goalOp.row, events: [goalOp.row], newId })
  const clock = (coach, values) => [{ id: newId(), kind: 'update', table: 'matches', match: { id: coach.match }, values }]
  // As an app version from before changes had an owner saved them
  const oldAppSaves = (...actions) => localStorage.setItem(KEY, JSON.stringify(actions.flatMap((ops) =>
    ops.map((op, i) => ({ ...op, ...(i > 0 && !op.dependsOn ? { dependsOn: ops[i - 1].id } : {}) })))))

  describe('accounts', () => {
    it('a waiting goal survives another login, which changes nothing in its league, and goes when its account is back', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const ops = goal(ann)
      await tab.outbox.runBatchOrQueue(ops, of(ann))
      await tab.outbox.runBatchOrQueue(clock(ann, { timer_status: 'running' }), of(ann))
      goOnline(true)
      await tab.signOut()
      await tab.signIn(ben)
      await tab.outbox.flush()
      expect(writes).toEqual([])
      expect(await eventIds(ann)).toEqual([])
      expect(await match(ann)).toMatchObject({ team1_score: 0, timer_status: 'stopped' })
      expect(await tab.outbox.runBatchOrQueue(goal(ben), of(ben))).toBe('sent')
      expect((await match(ben)).team1_score).toBe(1)
      expect(saved()).toHaveLength(3)

      await tab.signOut()
      await tab.signIn(ann)
      await vi.waitFor(() => expect(saved()).toEqual([]), 10_000)
      expect(await eventIds(ann)).toEqual([ops[0].row.id])
      expect(await match(ann)).toMatchObject({ team1_score: 1, timer_status: 'running' })
      expect(writes.map((w) => w.user)).toEqual([ben, ben, ann, ann, ann].map((c) => c.owner))
    })

    it('the token named by the request wins over the login the client has', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const { data: { session } } = await tab.supabase.auth.getSession()
      await tab.signOut()
      await tab.signIn(ben)
      const update = (coach) => tab.supabase.from('matches').update({ team1_score: 4 }, { count: 'exact' }).match({ id: coach.match })
        .setHeader('Authorization', `Bearer ${session.access_token}`)
      expect(await update(ann)).toMatchObject({ error: null, status: 204, count: 1 })
      expect(await update(ben)).toMatchObject({ error: null, status: 204, count: 0 })
      expect((await match(ben)).team1_score).toBe(0)
    })

    it.each(['signs out', 'switches'])('when the coach %s while a request is under way, it still counts as theirs and the rest waits', async (how) => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const ops = goal(ann)
      await tab.outbox.runBatchOrQueue(ops, of(ann))
      const other = await openTab()
      goOnline(true)
      net.before = async ({ path }) => {
        if (!path.endsWith('/match_events')) return
        net.before = null
        await other.signOut()
        if (how === 'switches') await other.signIn(ben)
      }
      expect(await tab.outbox.flush(ann.owner)).toBe(false)
      expect(await eventIds(ann)).toEqual([ops[0].row.id])
      // 1 once the database counts the goal itself (20261205000001_score_from_events), 0 before
      expect([0, 1]).toContain((await match(ann)).team1_score)
      expect(saved().map((op) => op.id)).toEqual([ops[1].id])
      await tab.signIn(ann)
      await vi.waitFor(() => expect(saved()).toEqual([]), 10_000)
      expect((await match(ann)).team1_score).toBe(1)
    })
  })

  describe('network', () => {
    it('sends everything in order after a loss of signal and a reload', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const [g1, g2] = [goal(ann), goal(ann, 1)]
      await tab.outbox.runBatchOrQueue(g1, of(ann))
      await tab.outbox.runBatchOrQueue(g2, of(ann))
      await tab.outbox.runBatchOrQueue(undo(ann, g1[0], 2), of(ann))
      await tab.outbox.runBatchOrQueue(swap(ann), of(ann))
      goOnline(true)
      const reloaded = await openTab()
      expect(await reloaded.outbox.flush(ann.owner)).toBe(true)
      expect((await match(ann)).team1_score).toBe(1)
      expect(await eventIds(ann)).toHaveLength(3)
      expect(await teamOf(ann.players[0])).toEqual([ann.teams[1]])
      expect(reloaded.outbox.rejected(ann.owner)).toBe(0)
    })

    it('a change whose answer was lost is sent again without harm: every kind', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const g = goal(ann)
      for (const op of [...g, ...swap(ann), ...undo(ann, g[0], 1)]) {
        net.loseNextAnswer = true
        expect(await tab.outbox.runOrQueue(op, of(ann))).toBe('queued')
        const reloaded = await openTab()
        expect(await reloaded.outbox.flush(ann.owner)).toBe(true)
        await tab.outbox.flush(ann.owner)
      }
      expect(tab.outbox.rejected(ann.owner)).toBe(0)
      expect((await match(ann)).team1_score).toBe(0)
      expect(await eventIds(ann)).toHaveLength(2)
      expect(await teamOf(ann.players[0])).toEqual([ann.teams[1]])
    })
  })

  describe('logins', () => {
    // The session as saved on the phone, with some of it changed
    const changeSession = (change) => localStorage.setItem(AUTH_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(AUTH_KEY)), ...change }))

    it('a token the server no longer takes keeps the change waiting', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const { access_token } = JSON.parse(localStorage.getItem(AUTH_KEY))
      changeSession({ access_token: access_token.slice(0, -8) + 'AAAAAAAA' })
      expect(await tab.outbox.runBatchOrQueue(goal(ann), of(ann))).toBe('queued')
      expect(writes.map((w) => w.status)).toEqual([401])
      changeSession({ access_token })
      expect(await tab.outbox.flush(ann.owner)).toBe(true)
      expect((await match(ann)).team1_score).toBe(1)
    })

    it('an expired token is renewed on the way', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const before = JSON.parse(localStorage.getItem(AUTH_KEY)).refresh_token
      changeSession({ expires_at: Math.floor(Date.now() / 1000) - 10 })
      expect(await tab.outbox.runBatchOrQueue(goal(ann), of(ann))).toBe('sent')
      expect(JSON.parse(localStorage.getItem(AUTH_KEY)).refresh_token).not.toBe(before)
    })

    it('expired and revoked: the changes wait for the next sign-in', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const { access_token } = JSON.parse(localStorage.getItem(AUTH_KEY))
      await admin.auth.admin.signOut(access_token, 'global')
      changeSession({ expires_at: Math.floor(Date.now() / 1000) - 10 })
      expect(await tab.outbox.runBatchOrQueue(goal(ann), of(ann))).toBe('queued')
      expect(writes).toEqual([])
      expect(tab.outbox.pending(ann.owner)).toHaveLength(2)
      await tab.signIn(ann)
      await vi.waitFor(() => expect(saved()).toEqual([]), 10_000)
      expect((await match(ann)).team1_score).toBe(1)
    })

    it('a disabled account keeps its changes until it is enabled again', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const g = goal(ann)
      const before = goal(ann)
      await tab.outbox.runBatchOrQueue(g, of(ann))
      await tab.outbox.runBatchOrQueue(undo(ann, before[0], 1), of(ann))
      goOnline(true)
      await disable(ann, true)
      expect(await tab.outbox.flush(ann.owner)).toBe(false)
      expect(tab.outbox.pending(ann.owner)).toHaveLength(5)
      expect(tab.outbox.rejected(ann.owner)).toBe(0)
      // Each kind on its own: an insert is refused, an update and a delete change no rows
      for (const op of [undo(ann, g[0], 1)[1], clock(ann, { period: 2 })[0]]) {
        localStorage.setItem(KEY, '[]')
        const alone = await openTab()
        expect(await alone.outbox.runOrQueue(op, of(ann))).toBe('queued')
        expect(alone.outbox.rejected(ann.owner)).toBe(0)
      }
      await disable(ann, false)
      const back = await openTab()
      expect(await back.outbox.flush(ann.owner)).toBe(true)
    })
  })

  describe('refused by the server', () => {
    const refusals = {
      'the match is gone (new event)': [async (c) => ok(admin.from('matches').delete().eq('id', c.match)), goal, { code: 'P0001', status: 400 }],
      'the match is gone (clock)': [async (c) => ok(admin.from('matches').delete().eq('id', c.match)), (c) => clock(c, { timer_status: 'running' }), { status: 204 }],
      'the league is gone': [async (c) => ok(admin.from('leagues').delete().eq('id', c.league)), goal, { code: '42501', status: 403 }],
      'the player is gone': [async (c) => ok(admin.from('players').delete().eq('id', c.players[0])), goal, { code: '23503', status: 409 }],
      'someone else has moved the players': [async (c) => ok(admin.from('team_players').update({ team_id: c.teams[2] }).eq('player_id', c.players[0])), swap, { status: 204 }],
      'a value the database does not know': [async () => {}, (c) => goal(c).map((op) => op.row ? { ...op, row: { ...op.row, event_type: 'header' } } : op), { code: '22P02', status: 400 }],
    }
    it.each(Object.entries(refusals))('%s: the whole change is kept to look at, also after a reload', async (_, [arrange, make, why]) => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const ops = make(ann)
      await tab.outbox.runBatchOrQueue(ops, of(ann))
      await arrange(ann)
      goOnline(true)
      expect(await tab.outbox.flush(ann.owner)).toBe(false)
      expect(saved()).toEqual([])
      const reloaded = await openTab()
      const [refused, ...more] = reloaded.outbox.refused(ann.owner)
      expect(more).toEqual([])
      expect(refused).toMatchObject(why)
      expect(refused.ops).toMatchObject(ops)
      expect(reloaded.outbox.refused(ben.owner)).toEqual([])
      // Nothing is sent again by itself
      const sent = writes.length
      expect(await reloaded.outbox.flush(ann.owner)).toBe(true)
      expect(writes).toHaveLength(sent)
    })

    it('a finished match still takes changes: the server does not refuse those', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      await ok(admin.from('matches').update({ status: 'completed' }).eq('id', ann.match))
      expect(await tab.outbox.runBatchOrQueue(goal(ann), of(ann))).toBe('sent')
    })
  })

  describe('two tabs of the same account', () => {
    it('an old score waiting in one is not sent over a newer one from the other', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      await tab.outbox.runBatchOrQueue(goal(ann), of(ann))
      const forgotten = await openTab()
      goOnline(true)
      expect(await tab.outbox.flush(ann.owner)).toBe(true)
      expect(await tab.outbox.runBatchOrQueue(goal(ann, 1), of(ann))).toBe('sent')
      expect((await match(ann)).team1_score).toBe(2)
      await forgotten.outbox.flush(ann.owner)
      expect((await match(ann)).team1_score).toBe(2)
    })

    it('an event undone in one is not brought back by the other', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      const g = goal(ann)
      await tab.outbox.runBatchOrQueue(g, of(ann))
      const forgotten = await openTab()
      goOnline(true)
      await tab.outbox.flush(ann.owner)
      await tab.outbox.runBatchOrQueue(undo(ann, g[0], 1), of(ann))
      await forgotten.outbox.flush(ann.owner)
      expect(await eventIds(ann)).toEqual([])
      expect((await match(ann)).team1_score).toBe(0)
    })

    it('sending at the same time, with a slow answer, each change goes once and in order', async () => {
      // The browser's locks, which jsdom does not have
      vi.stubGlobal('navigator', new Proxy(navigator, { get: (target, name) => name === 'locks' ? process.getBuiltinModule('node:worker_threads').locks : Reflect.get(target, name, target) }))
      const tab = await openTab()
      await tab.signIn(ann)
      goOnline(false)
      for (let n = 0; n < 4; n++) await tab.outbox.runBatchOrQueue(goal(ann, n), of(ann))
      const second = await openTab()
      goOnline(true)
      let turn = 0
      net.before = ({ method }) => method === 'GET' ? undefined : new Promise((r) => setTimeout(r, turn++ % 2 ? 5 : 80))
      await Promise.all([tab.outbox.flush(ann.owner), second.outbox.flush(ann.owner)])
      expect(writes.filter((w) => w.method === 'PATCH').map((w) => w.body.team1_score)).toEqual([1, 2, 3, 4])
      expect(writes).toHaveLength(8)
      expect((await match(ann)).team1_score).toBe(4)
    })
  })

  describe('changes saved without an owner', () => {
    it('are placed by the real security rules, sent only by their own account, and hold nobody up', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      await tab.outbox.runBatchOrQueue(goal(ann), of(ann))
      const [existing] = await eventIds(ann)
      const other = goal(ann, 1)
      oldAppSaves(other, swap(ann), undo(ann, { row: { id: existing, event_type: 'goal', team_id: ann.teams[0] } }, 2))
      await tab.signOut()
      const asBen = await openTab()
      await asBen.signIn(ben)
      expect(await asBen.outbox.flush(ben.owner)).toBe(true)
      expect(asBen.outbox.pending(ben.owner)).toEqual([])
      expect(await asBen.outbox.runBatchOrQueue(goal(ben), of(ben))).toBe('sent')
      expect(saved()).toHaveLength(9)
      await asBen.signOut()
      await asBen.signIn(ann)
      await vi.waitFor(() => expect(saved()).toEqual([]), 10_000)
      expect((await match(ann)).team1_score).toBe(1)
      expect(await teamOf(ann.players[0])).toEqual([ann.teams[1]])
      expect(asBen.outbox.rejected(ann.owner)).toBe(0)
    })

    it('one that names no real row, or very many of them, does not keep the others from being placed', async () => {
      const tab = await openTab()
      await tab.signIn(ann)
      const broken = { id: 'broken', kind: 'insert', table: 'match_events', row: { id: 'x', match_id: 'not-a-match' } }
      const gone = Array.from({ length: 400 }, () => ({ id: newId(), kind: 'delete', table: 'match_events', match: { id: newId() } }))
      const g = goal(ann)
      const card = { row: { id: newId(), match_id: ann.match, player_id: ann.players[0], team_id: ann.teams[0], event_type: 'yellow_card', period: 1 } }
      await ok(admin.from('match_events').insert(card.row))
      oldAppSaves([broken], ...gone.map((op) => [op]), g, undo(ann, card, 0))
      const reloaded = await openTab()
      await reloaded.outbox.flush(ann.owner)
      expect(await eventIds(ann)).toEqual([g[0].row.id])
      expect((await match(ann)).team1_score).toBe(1)
      expect(saved()).toHaveLength(401)
    })

    it('are not sent as someone else when the account changes while the server is asked', async () => {
      const tab = await openTab()
      await tab.signIn(ben)
      const benSession = localStorage.getItem(AUTH_KEY)
      await tab.signOut()
      await tab.signIn(ann)
      const g = goal(ann)
      oldAppSaves(g)
      const reloaded = await openTab()
      await reloaded.outbox.flush() // a first try may already be under way
      localStorage.setItem(KEY, '[]')
      oldAppSaves(goal(ann, 1))
      net.before = ({ path }) => { if (path.endsWith('/leagues')) { net.before = null; localStorage.setItem(AUTH_KEY, benSession) } }
      const switched = await openTab()
      await switched.outbox.flush(ben.owner)
      const after = writes.slice(2)
      // Whatever went out went as Ann; nothing was sent as Ben or lost
      expect(after.every((w) => w.user === ann.owner)).toBe(true)
      expect(saved().length + after.length).toBe(2)
      expect(switched.outbox.rejected(ann.owner) + switched.outbox.rejected(ben.owner)).toBe(0)
    })
  })

  it('an account that changes while a swap is checked does not turn it into a refusal', async () => {
    const tab = await openTab()
    await tab.signIn(ben)
    const benSession = localStorage.getItem(AUTH_KEY)
    await tab.signOut()
    await tab.signIn(ann)
    const [first] = swap(ann)
    net.loseNextAnswer = true
    expect(await tab.outbox.runOrQueue(first, of(ann))).toBe('queued')
    net.before = ({ method, path }) => { if (method === 'GET' && path.endsWith('/team_players')) { net.before = null; localStorage.setItem(AUTH_KEY, benSession) } }
    expect(await tab.outbox.flush(ann.owner)).toBe(true)
    expect(tab.outbox.rejected(ann.owner)).toBe(0)
  })
}
