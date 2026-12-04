import { supabase } from './supabase'
import { canStillWork, createOutbox, type Login } from './outbox'
import { originsOf } from './outboxOrigins'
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

// The outbox tries again by itself, so a question that fails is not repeated by the client meanwhile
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
    const { data, error } = await withNetworkToastsMuted(() => as(supabase.from(table).select('*').match(match).retry(false), token))
    if (error) throw error
    return data.length > 0
  },
  findOrigins: (ops, { token }) => originsOf(ops, async (table, columns, ids) => {
    const { data, error, status } = await withNetworkToastsMuted(() => as(supabase.from(table).select(columns).in('id', ids).retry(false), token))
    if (error && canStillWork(status)) throw error
    return (data ?? []) as unknown as Row[]
  }),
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
