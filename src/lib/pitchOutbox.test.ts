// The pitch outbox with the real Supabase client, against a small fake server that applies the
// league security rules. Two coaches, Ann and Ben, use the same phone; each owns one league.
import { vi } from 'vitest'
import { createFakeServer, sessionOf, type FakeServer } from '../test/fakeServer'
import type { OutboxOp } from './outbox'

const KEY = 'scoreleader.outbox'
const AUTH_KEY = 'sb-example-auth-token'
const ann = { owner: 'ann', league: 'LA' }
const ben = { owner: 'ben', league: 'LB' }

let server: FakeServer
let online: { mockReturnValue: (v: boolean) => unknown }

beforeEach(() => {
  localStorage.clear()
  server = createFakeServer({
    leagues: [{ id: 'LA', owner_id: 'ann' }, { id: 'LA2', owner_id: 'ann' }, { id: 'LB', owner_id: 'ben' }],
    matches: [
      { id: 'mA', league_id: 'LA', team1_score: 0, timer_status: 'stopped' },
      { id: 'mA2', league_id: 'LA2', team1_score: 0, timer_status: 'stopped' },
      { id: 'mB', league_id: 'LB', team1_score: 0, timer_status: 'stopped' },
    ],
    match_events: [{ id: 'card', match_id: 'mA', league_id: 'LA' }],
    teams: [{ id: 't1', league_id: 'LA' }, { id: 't2', league_id: 'LA' }],
    team_players: [{ team_id: 't1', player_id: 'p1', league_id: 'LA' }],
  }, { ann: {}, ben: {} })
  vi.stubGlobal('fetch', server.fetch)
  // Tabs share only localStorage here, the worst case: no message says the account has changed
  vi.stubGlobal('BroadcastChannel', undefined)
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'dummy-key')
  online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
})

const tabs: { close: () => Promise<unknown> }[] = []
// Anything the auth client's events have put off until later
const nextTask = () => new Promise((r) => setTimeout(r, 0))
afterEach(async () => {
  await nextTask()
  goOnline(true)
  server.before = null
  for (const tab of tabs.splice(0)) await tab.close()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// A fresh copy of the app's modules, as a newly opened or reloaded tab has
async function openTab() {
  vi.resetModules()
  const interval = vi.spyOn(globalThis, 'setInterval')
  const { outbox } = await import('./pitchOutbox')
  const { supabase } = await import('./supabase')
  const timers = interval.mock.results.map((r) => r.value)
  interval.mockRestore()
  tabs.push({ close: async () => {
    timers.forEach((id) => clearInterval(id))
    await supabase.auth.stopAutoRefresh()
    await outbox.flush()
  } })
  await supabase.auth.getSession()
  return {
    outbox, supabase,
    signIn: async (who: string) => {
      await supabase.auth.signInWithPassword({ email: `${who}@example.com`, password: 'x' })
      await nextTask()
    },
    signOut: async () => { await supabase.auth.signOut() },
  }
}
// The login another tab has just written to the shared storage
const signedInElsewhere = (who: string) => localStorage.setItem(AUTH_KEY, JSON.stringify(sessionOf(who)))
const goOnline = (on: boolean) => { online.mockReturnValue(on); server.online = on }

const goal = (id: string, matchId: string): OutboxOp => ({ id: `op-${id}`, kind: 'insert', table: 'match_events', row: { id, match_id: matchId } })
const score = (id: string, matchId: string, n = 1): OutboxOp => ({ id, kind: 'update', table: 'matches', match: { id: matchId }, values: { team1_score: n } })
const start = (id: string, matchId: string): OutboxOp => ({ id, kind: 'update', table: 'matches', match: { id: matchId }, values: { timer_status: 'running' } })
const undoCard = (id: string): OutboxOp => ({ id, kind: 'delete', table: 'match_events', match: { id: 'card' } })
const match = (id: string) => server.tables.matches.find((m) => m.id === id)!
const events = () => server.tables.match_events.map((e) => e.id)
const saved = () => JSON.parse(localStorage.getItem(KEY) ?? '[]') as OutboxOp[]

describe('another account signs in on the same phone', () => {
  it('never sends or drops a goal waiting from the first account, and sends it when that account is back', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    goOnline(true)
    await tab.signOut()
    await tab.signIn('ben')
    await tab.outbox.flush()
    expect(server.writes()).toEqual([])
    expect(saved().map((op) => op.id)).toEqual(['op-g1', 's1'])
    expect(tab.outbox.rejected('ann')).toBe(0)
    expect(tab.outbox.rejected('ben')).toBe(0)

    await tab.signOut()
    await tab.signIn('ann')
    await vi.waitFor(() => expect(saved()).toEqual([]))
    expect(server.writes().map((c) => c.user)).toEqual(['ann', 'ann'])
    expect(events()).toContain('g1')
    expect(match('mA').team1_score).toBe(1)
  })

  it('does not count a clock change as sent when the server changed no rows for the other account', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runOrQueue(start('c1', 'mA'), ann)
    goOnline(true)
    signedInElsewhere('ben')
    await tab.outbox.flush()
    expect(match('mA').timer_status).toBe('stopped')
    expect(saved().map((op) => op.id)).toEqual(['c1'])
  })

  it('does not count an undo as sent when the server deleted no rows for the other account', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runOrQueue(undoCard('u1'), ann)
    goOnline(true)
    signedInElsewhere('ben')
    await tab.outbox.flush()
    expect(events()).toContain('card')
    expect(saved().map((op) => op.id)).toEqual(['u1'])
  })

  it('sends with the login that was checked, even if another tab changes the account in between', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    const getSession = tab.supabase.auth.getSession.bind(tab.supabase.auth)
    vi.spyOn(tab.supabase.auth, 'getSession').mockImplementationOnce(async () => {
      const result = await getSession()
      signedInElsewhere('ben')
      return result
    })
    expect(await tab.outbox.runOrQueue(goal('g1', 'mA'), ann)).toBe('sent')
    expect(server.writes().map((c) => c.user)).toEqual(['ann'])
    expect(events()).toContain('g1')
  })

  it('stops in the middle of sending when the account changes there, and keeps the rest', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    goOnline(true)
    server.before = () => { server.before = null; signedInElsewhere('ben') }
    expect(await tab.outbox.flush('ann')).toBe(false)
    expect(server.writes().map((c) => [c.table, c.user])).toEqual([['match_events', 'ann']])
    expect(saved().map((op) => op.id)).toEqual(['s1'])

    signedInElsewhere('ann')
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(match('mA').team1_score).toBe(1)
  })

  it('lets the other account work: its changes go at once and the waiting ones are not its own', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runOrQueue(goal('g1', 'mA'), ann)
    goOnline(true)
    signedInElsewhere('ben')

    expect(tab.outbox.pending('ben')).toEqual([])
    expect(await tab.outbox.flush('ben')).toBe(true)
    expect(await tab.outbox.runBatchOrQueue([goal('g2', 'mB'), score('s2', 'mB')], ben)).toBe('sent')
    expect(server.writes().map((c) => c.user)).toEqual(['ben', 'ben'])
    expect(match('mB').team1_score).toBe(1)
    expect(tab.outbox.pending('ann').map((op) => op.id)).toEqual(['op-g1'])
  })

  it('after a reload as the other account, still keeps them for the first', async () => {
    const first = await openTab()
    await first.signIn('ann')
    goOnline(false)
    await first.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    goOnline(true)
    signedInElsewhere('ben')
    const second = await openTab()
    await second.outbox.flush()
    expect(server.writes()).toEqual([])
    expect(second.outbox.pending('ben')).toEqual([])
    expect(saved()).toHaveLength(2)
  })

  it('sends what a closed tab left behind when its account signs in in a tab that was already open', async () => {
    const open = await openTab()
    await open.signIn('ben')
    const closed = await openTab()
    await closed.signIn('ann')
    goOnline(false)
    await closed.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    goOnline(true)
    await open.signOut()
    await open.signIn('ann')
    await vi.waitFor(() => expect(match('mA').team1_score).toBe(1))
    expect(saved()).toEqual([])
  })
})

describe('a write the server did not make', () => {
  it('is reported when the match is gone: an update that changed no rows', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    server.tables.matches = server.tables.matches.filter((m) => m.id !== 'mA')
    expect(await tab.outbox.runOrQueue(score('s1', 'mA'), ann)).toBe('failed')
    expect(tab.outbox.rejected('ann')).toBe(1)
  })

  // Refused everything, or changing no rows, until it is enabled again: nothing is lost meanwhile
  it.each([undoCard('u1'), goal('g1', 'mA'), score('s1', 'mA')])('waits while the account is disabled, and goes when it is enabled again (%#)', async (op) => {
    const tab = await openTab()
    await tab.signIn('ann')
    server.accounts.ann.disabled = true
    expect(await tab.outbox.runOrQueue(op, ann)).toBe('queued')
    expect(events()).toEqual(['card'])
    expect(tab.outbox.pending('ann').map((waiting) => waiting.id)).toEqual([op.id])
    expect(tab.outbox.rejected('ann')).toBe(0)
    server.accounts.ann.disabled = false
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(server.writes().at(-1)).toMatchObject({ user: 'ann' })
  })

  it('is reported with the league gone: there is nobody left to wait for', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    server.tables.leagues = server.tables.leagues.filter((l) => l.id !== 'LA')
    server.tables.match_events = []
    expect(await tab.outbox.runOrQueue(undoCard('u1'), ann)).toBe('failed')
    expect(tab.outbox.refused('ann')).toMatchObject([{ id: 'u1', status: 204, ops: [{ id: 'u1' }] }])
  })

  it('is not confused with a retry of one whose answer was lost', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    const swap: OutboxOp = { id: 'w1', kind: 'update', table: 'team_players', match: { player_id: 'p1', team_id: 't1' }, values: { team_id: 't2' } }
    for (const op of [goal('g1', 'mA'), score('s1', 'mA'), swap, undoCard('u1')]) {
      server.loseNextAnswer = true
      expect(await tab.outbox.runOrQueue(op, ann)).toBe('queued')
      const reloaded = await openTab()
      expect(await reloaded.outbox.flush('ann')).toBe(true)
      await tab.outbox.flush('ann')
    }
    expect(tab.outbox.rejected('ann')).toBe(0)
    expect(saved()).toEqual([])
    expect(server.tables.team_players).toEqual([{ team_id: 't2', player_id: 'p1', league_id: 'LA' }])
    expect(events()).toEqual(['g1'])
  })

  it('a swap that someone else overtook is reported', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    server.tables.team_players[0].team_id = 't3'
    const swap: OutboxOp = { id: 'w1', kind: 'update', table: 'team_players', match: { player_id: 'p1', team_id: 't1' }, values: { team_id: 't2' } }
    expect(await tab.outbox.runOrQueue(swap, ann)).toBe('failed')
    expect(tab.outbox.rejected('ann')).toBe(1)
  })
})

describe('another open tab', () => {
  it('sends, records and dismisses: this one follows without a reload', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runOrQueue(goal('g1', 'mA'), ann)
    const change = vi.fn()
    tab.outbox.subscribe(change)
    // As the other tab leaves it: refused
    const refused = [{ id: 'op-g1', at: '2026-12-01T19:30:00Z', status: 409, ops: saved() }]
    localStorage.setItem(`${KEY}.refused.ann`, JSON.stringify(refused))
    localStorage.setItem(KEY, '[]')
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
    expect(change).toHaveBeenCalled()
    expect(tab.outbox.pending('ann')).toEqual([])
    expect(tab.outbox.refused('ann')).toEqual(refused)
    change.mockClear()
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }))
    expect(change).not.toHaveBeenCalled()
  })

  it.each(['no such thing as locks', 'another tab holding the lock without end', 'locks that are refused'])('a goal still goes out with %s', async (kind) => {
    const tab = await openTab()
    await tab.signIn('ann')
    const request = vi.fn((_: string, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      if (kind === 'locks that are refused') reject(new Error('SecurityError'))
      signal.addEventListener('abort', () => reject(signal.reason))
    }))
    Object.defineProperty(navigator, 'locks', { value: kind === 'no such thing as locks' ? undefined : { request }, configurable: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const sent = tab.outbox.runOrQueue(goal('g1', 'mA'), ann)
      await vi.advanceTimersByTimeAsync(25_000)
      expect(await sent).toBe('sent')
    } finally {
      vi.useRealTimers()
      Reflect.deleteProperty(navigator, 'locks')
    }
    expect(events()).toContain('g1')
  })
})

describe('the account that made a change', () => {
  it('is known at once, offline and with an expired login, and gets it sent after signing in again', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    localStorage.setItem(AUTH_KEY, JSON.stringify(sessionOf('ann', -10)))
    const queued = tab.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    expect(saved()).toMatchObject([{ id: 'op-g1', ...ann }, { id: 's1', ...ann, dependsOn: 'op-g1' }])
    expect(await queued).toBe('queued')
    // The server is back but the login could not be renewed
    localStorage.removeItem(AUTH_KEY)
    goOnline(true)
    expect(await tab.outbox.flush('ann')).toBe(false)
    expect(server.writes()).toEqual([])
    await tab.signIn('ann')
    await vi.waitFor(() => expect(match('mA').team1_score).toBe(1))
  })

  it('can have changes waiting in two leagues: each keeps its own, and all are sent', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    await tab.outbox.runBatchOrQueue([goal('g2', 'mA2'), score('s2', 'mA2', 3)], { owner: 'ann', league: 'LA2' })
    expect(saved().map((op) => op.league)).toEqual(['LA', 'LA', 'LA2', 'LA2'])
    goOnline(true)
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect([match('mA').team1_score, match('mA2').team1_score]).toEqual([1, 3])
  })

  it('keeps its place when the network fails in the middle and the page is reloaded', async () => {
    const tab = await openTab()
    await tab.signIn('ann')
    goOnline(false)
    await tab.outbox.runBatchOrQueue([goal('g1', 'mA'), score('s1', 'mA')], ann)
    online.mockReturnValue(true)
    server.online = true
    server.before = (call) => { if (call.method === 'PATCH') throw new TypeError('Failed to fetch') }
    expect(await tab.outbox.flush('ann')).toBe(false)
    expect(saved()).toMatchObject([{ id: 's1', ...ann }])

    server.before = null
    const reloaded = await openTab()
    expect(await reloaded.outbox.flush('ann')).toBe(true)
    expect(match('mA').team1_score).toBe(1)
    expect(saved()).toEqual([])
  })
})

// Saved by an app version from before changes had an owner, or by a tab still running it
describe('changes saved without an owner', () => {
  const oldAppSaves = (...ops: OutboxOp[]) => localStorage.setItem(KEY, JSON.stringify([...saved(), ...ops]))
  const undoGoal: OutboxOp[] = [
    { id: 'd1', kind: 'delete', table: 'match_events', match: { related_event_id: 'gone' } },
    { id: 'd2', kind: 'delete', table: 'match_events', match: { id: 'gone' }, dependsOn: 'd1' },
    { ...score('d3', 'mA', 0), dependsOn: 'd2' },
  ]

  it('are sent as before when their account is signed in', async () => {
    signedInElsewhere('ann')
    const swap: OutboxOp = { id: 'w1', kind: 'update', table: 'team_players', match: { player_id: 'p1', team_id: 't1' }, values: { team_id: 't2' } }
    oldAppSaves(goal('g1', 'mA'), { ...score('s1', 'mA'), dependsOn: 'op-g1' }, swap, undoCard('u1'))
    const tab = await openTab()
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(saved()).toEqual([])
    expect(events()).toEqual(['g1'])
    expect(match('mA').team1_score).toBe(1)
    expect(server.tables.team_players[0].team_id).toBe('t2')
    expect(tab.outbox.rejected('ann')).toBe(0)
  })

  it('are never sent by another account, which can work meanwhile, and go when their own is back', async () => {
    signedInElsewhere('ben')
    oldAppSaves(goal('g1', 'mA'), { ...score('s1', 'mA'), dependsOn: 'op-g1' }, undoCard('u1'))
    const tab = await openTab()
    expect(await tab.outbox.flush('ben')).toBe(true)
    expect(server.writes()).toEqual([])
    expect(tab.outbox.pending('ben')).toEqual([])
    expect(await tab.outbox.runOrQueue(goal('g2', 'mB'), ben)).toBe('sent')
    expect(saved()).toHaveLength(3)

    await tab.signOut()
    await tab.signIn('ann')
    await vi.waitFor(() => expect(saved()).toEqual([]))
    expect(server.writes().map((c) => c.user)).toEqual(['ben', 'ann', 'ann', 'ann'])
  })

  it('stay together as one action, even when the undone goal is no longer there to ask about', async () => {
    signedInElsewhere('ann')
    match('mA').team1_score = 1
    oldAppSaves(...undoGoal)
    const tab = await openTab()
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(match('mA').team1_score).toBe(0)
    expect(tab.outbox.rejected('ann')).toBe(0)
  })

  it('still show to the coach at the pitch while the server cannot be asked', async () => {
    signedInElsewhere('ann')
    oldAppSaves(goal('g1', 'mA'))
    goOnline(false)
    const tab = await openTab()
    expect(tab.outbox.pending('ann')).toHaveLength(1)
    online.mockReturnValue(true) // the phone thinks it is online, the requests still fail
    expect(await tab.outbox.flush('ann')).toBe(false)
    expect(saved()).toHaveLength(1)
    goOnline(true)
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(events()).toContain('g1')
  })

  it('are placed even next to one whose id makes the server refuse the question', async () => {
    signedInElsewhere('ann')
    oldAppSaves(goal('bad', 'not-an-id'), goal('g1', 'mA'), score('s1', 'mA'), goal('g2', 'mA2'))
    server.before = (call) => {
      if (call.method === 'GET' && call.table === 'matches' && call.query.includes('not-an-id')) {
        return new Response(JSON.stringify({ code: '22P02', message: 'invalid input syntax for type uuid' }), { status: 400 })
      }
    }
    const tab = await openTab()
    const { onToast } = await import('./toast')
    const toast = vi.fn()
    onToast(toast)
    expect(await tab.outbox.flush('ann')).toBe(true)
    expect(events()).toEqual(['card', 'g1', 'g2'])
    expect(saved().map((op) => op.id)).toEqual(['op-bad'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('that nobody can place stay on the phone, hold nothing up and are not called refused', async () => {
    signedInElsewhere('ann')
    oldAppSaves(goal('g1', 'deleted-match'), { id: 'd9', kind: 'delete', table: 'match_events', match: { id: 'deleted-event' } })
    const tab = await openTab()
    expect(await tab.outbox.runOrQueue(goal('g2', 'mA'), ann)).toBe('sent')
    expect(tab.outbox.pending('ann')).toEqual([])
    expect(tab.outbox.rejected('ann')).toBe(0)
    expect(saved().map((op) => op.id)).toEqual(['op-g1', 'd9'])
  })
})
