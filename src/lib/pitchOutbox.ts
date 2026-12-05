import { supabase } from './supabase'
import { canStillWork, createOutbox, type Login } from './outbox'
import { originsOf } from './outboxOrigins'
import { quietSignal } from './reportingFetch'
import { OUTBOX_KEY } from './savedChanges'
import { withNetworkToastsMuted } from './toast'

type Row = Record<string, unknown>

const RETRY_MS = 15_000

const memoryStorage = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}

const storageSettings = (() => {
  try {
    // Access can be denied altogether. Keep reading an existing queue even if writes
    // currently fail (e.g. quota exceeded); createOutbox detects each failed save.
    return { storage: window.localStorage, persistent: true }
  } catch {
    return { storage: memoryStorage(), persistent: false }
  }
})()

// No session also when an expired login could not be renewed; the changes wait until it can.
// Read from the browser's storage each time, so a switch in another tab shows here at once.
const login = async (): Promise<Login | null> => {
  const { session } = (await supabase.auth.getSession()).data
  return session ? { account: session.user.id, token: session.access_token } : null
}

// The client normally adds whichever login it finds when the request leaves. A request that names
// its own keeps it, so it goes as the account that was checked.
const as = <Q extends { setHeader: (name: string, value: string) => Q }>(query: Q, token?: string) =>
  token ? query.setHeader('Authorization', `Bearer ${token}`) : query

// The app open in two tabs (or in one and on the home screen) has the same changes waiting in each:
// only one sends at a time. If another tab holds the lock too long (a browser can freeze a tab in the
// background), or the browser has no locks, this one goes on alone.
const LOCK_MS = 10_000
const exclusive = async <T>(run: () => Promise<T>): Promise<T> => {
  if (!navigator.locks) return run()
  const tooLong = new AbortController()
  const timer = setTimeout(() => tooLong.abort(), LOCK_MS)
  let result: Promise<T> | undefined
  const start = () => { clearTimeout(timer); return result = run() }
  try {
    return await navigator.locks.request('scoreleader.outbox', { signal: tooLong.signal }, start)
  } catch { return result ?? run() }
}

// A question to the server on the outbox's own account: it tries again by itself, so one that fails
// is neither repeated by the client meanwhile nor shown as a failed save
const ask = (table: string, columns: string, token?: string) =>
  as(supabase.from(table).select(columns).abortSignal(quietSignal()).retry(false), token)

// Some ids can make the server refuse the whole question: one that isn't an id, or too many of them
// for one address. Then each half is asked on its own, so the rest still gets an answer.
const rowsOf = async (table: string, columns: string, ids: string[], token?: string): Promise<Row[]> => {
  const { data, error, status } = await withNetworkToastsMuted(() => ask(table, columns, token).in('id', ids))
  if (!error) return data as unknown as Row[]
  if (canStillWork(status)) throw error
  const half = Math.ceil(ids.length / 2)
  return ids.length === 1 ? [] : [
    ...await rowsOf(table, columns, ids.slice(0, half), token), ...await rowsOf(table, columns, ids.slice(half), token),
  ]
}

export const outbox = createOutbox({
  ...storageSettings,
  isOnline: () => navigator.onLine !== false,
  login,
  client: {
    from: (table: string, token?: string) => ({
      insert: (row: Row) => withNetworkToastsMuted(() => as(supabase.from(table).insert(row), token)),
      update: (values: Row) => ({ match: (m: Row) => withNetworkToastsMuted(() => as(supabase.from(table).update(values, { count: 'exact' }).match(m), token)) }),
      delete: () => ({ match: (m: Row) => withNetworkToastsMuted(() => as(supabase.from(table).delete({ count: 'exact' }).match(m), token)) }),
    }),
  },
  exists: async (table, match, token) => {
    const { data, error } = await withNetworkToastsMuted(() => ask(table, '*', token).match(match))
    if (error) throw error
    return data.length > 0
  },
  findOrigins: (ops, { token }) => originsOf(ops, (table, columns, ids) => rowsOf(table, columns, ids, token)),
  exclusive,
})

// Send waiting changes as soon as the phone is back online, and keep retrying while any wait
if (typeof window !== 'undefined') {
  // Only for the account signed in: another one's waiting changes must not keep this one's screen
  // busy sending
  const send = async () => {
    const who = await login().catch(() => null)
    if (who) outbox.flush(who.account)
  }
  const sendWaiting = () => { if (outbox.pending().length > 0) send() }

  window.addEventListener('online', send)
  // Another tab has sent, recorded or dismissed something
  window.addEventListener('storage', (e) => { if (e.key?.startsWith(OUTBOX_KEY)) outbox.reread() })
  // Changes that waited for a login go as soon as there is one. Deferred: the auth client must
  // not be called from inside its own callback.
  let account: string | null | undefined
  supabase.auth.onAuthStateChange((event, session) => {
    const before = account
    if (session || event === 'SIGNED_OUT') account = session?.user.id ?? null
    if (account && before !== undefined && before !== account) outbox.reread()
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') setTimeout(sendWaiting, 0)
  })
  setInterval(sendWaiting, RETRY_MS)
  sendWaiting()
}

export const newId = () => crypto.randomUUID()
