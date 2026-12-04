// Changes made at the pitch (goals, cards, swaps, undo, clock) go through this outbox: they are
// sent straight away when possible, otherwise kept on the phone and sent in order later.

import { OUTBOX_KEY as KEY, parseChanges, refusedKey } from './savedChanges'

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

// An action the server refused: the change it refused and those that depended on it. Kept on this
// phone for its account until the coach has seen it. Never sent again: its score or clock can be old
// by now, so the coach enters what is missing on the screen of today.
export interface Refused { id: string; at: string; status: number; code?: string; message?: string; ops: OutboxOp[] }

// The account signed in now, and the token that makes a request its own
export interface Login { account?: string; token?: string }

// count: how many rows an update or delete changed, when the server says
interface Result { error: { message?: string; code?: string } | null; status: number; count?: number | null }

interface Client {
  from: (table: string, token?: string) => {
    insert: (row: Row) => PromiseLike<Result>
    update: (values: Row) => { match: (m: Row) => PromiseLike<Result> }
    delete: () => { match: (m: Row) => PromiseLike<Result> }
  }
}

interface Storage { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }

// Only a number: how many an app version from before refused changes were kept had refused
const OLD_REFUSALS_KEY = `${KEY}.rejected`
const DUPLICATE_KEY = '23505'
const UNAUTHORIZED = 401
// A timeout, rate limit or server outage never means the saved change is invalid.
const isTemporary = (status: number) => status === 408 || status === 429 || status >= 500
// The request never arrived, the login has expired, or the server is failing for now
export const canStillWork = (status: number) => status === 0 || status === UNAUTHORIZED || isTemporary(status)

export function createOutbox({
  client, storage, isOnline, persistent = true,
  login = async () => ({}), exists = async () => true, findOrigins = async () => new Map(), exclusive = (run) => run(),
}: {
  client: Client
  storage: Storage
  isOnline: () => boolean
  // null: nobody is signed in
  login?: () => Promise<Login | null>
  // Whether the server has such a row. Throws when it can't be asked now.
  exists?: (table: string, match: Row, token?: string) => Promise<boolean>
  // Whose the changes saved without an owner are, by op id, as far as this login can tell.
  // Throws when the server can't be asked now.
  findOrigins?: (ops: OutboxOp[], login: Login) => Promise<Map<string, Origin>>
  // Runs one send at a time among all open tabs, as far as the browser can do that
  exclusive?: <T>(run: () => Promise<T>) => Promise<T>
  persistent?: boolean
}) {
  let durable = persistent
  const read = () => parseChanges(storage.getItem(KEY)) as OutboxOp[]
  let queue: OutboxOp[] = []

  // Read from the storage each time: another tab can have had one refused, or dismissed
  const savedRefused = (owner?: string) =>
    (parseChanges(storage.getItem(refusedKey(owner))) as Refused[]).filter((item) => Array.isArray(item.ops))
  // Those that could not be saved yet. Until they are, their changes stay in the saved queue too.
  const unsaved = new Map<string, Refused>()
  const ownerOf = (item: Refused) => item.ops[0]?.owner
  const refused = (owner?: string): Refused[] => {
    let saved: Refused[] = []
    try { saved = savedRefused(owner) } catch { /* storage blocked */ }
    return [...saved, ...[...unsaved.values()].filter((item) => ownerOf(item) === owner && !saved.some(({ id }) => id === item.id))]
  }
  const oldRefusals = () => {
    try { return Number(storage.getItem(OLD_REFUSALS_KEY)) || 0 } catch { return 0 }
  }
  let flushing = false
  // Resolves with the accounts that had a change refused
  let draining: Promise<Set<string | undefined>> | null = null
  type Delivery = { op: OutboxOp; accepted: boolean }
  const listeners = new Set<(delivery?: Delivery) => void>()
  const waiting = new Set<{ ids: Set<string>; failed: boolean }>()
  const notify = (delivery?: Delivery) => listeners.forEach((listener) => listener(delivery))

  // Store only this tab's additions and removals against the latest saved queue. An
  // acknowledgement in another open tab must not erase a goal still waiting here.
  const changes = new Map<string, OutboxOp | null>()
  const save = () => {
    // A refused change is kept as such first, and only then leaves the queue: if the app is closed
    // in between it is in both, never in neither
    for (const item of unsaved.values()) {
      try {
        const saved = savedRefused(ownerOf(item))
        // Another tab can have had the same one refused
        if (!saved.some(({ id }) => id === item.id)) storage.setItem(refusedKey(ownerOf(item)), JSON.stringify([...saved, item]))
      } catch { continue }
      unsaved.delete(item.id)
      for (const op of item.ops) changes.set(op.id, null)
    }
    if (!changes.size) return
    try {
      const saved = new Map(read().map((op) => [op.id, op]))
      for (const [id, op] of changes) {
        if (op) saved.set(id, op)
        else saved.delete(id)
      }
      storage.setItem(KEY, JSON.stringify([...saved.values()]))
      changes.clear()
      durable = persistent
    } catch { durable = false }
  }

  // The saved queue as it is now, with what other tabs have sent, refused or added
  const sync = () => {
    save()
    try {
      if (changes.size > 0 || storage.getItem(KEY) === null) return // not all of it could be saved
      const saved = read()
      const known = new Set([...new Set(saved.map((op) => op.owner))].flatMap(refused).flatMap((item) => item.ops.map((op) => op.id)))
      queue = saved.filter((op) => !known.has(op.id))
    } catch { /* storage blocked: go on with what is in this page */ }
  }
  try { storage.getItem(KEY); sync() } catch { durable = false }

  // Changes without an owner that an account turned out not to own, as 'account op'
  const notOwned = new Set<string>()
  // The waiting changes of one account. One without an owner still counts for everyone until the
  // server has been asked, so a coach who updates the app at the pitch keeps seeing his goals.
  const pending = (owner?: string) => queue.filter((op) =>
    owner === undefined || op.owner === owner || (!op.owner && !notOwned.has(`${owner} ${op.id}`)))

  // Before accounts were kept apart, changes were saved without an owner, and a tab that still runs
  // that version goes on doing so. Guessing would hand them to whoever signs in next, so the server
  // is asked whose league they are in. Those this login can't place stay on the phone.
  const claim = async (who: Login) => {
    const unknown = who.account ? queue.filter((op) => !op.owner && !notOwned.has(`${who.account} ${op.id}`)) : []
    if (unknown.length === 0) return
    const origins = await findOrigins(unknown, who)
    queue = queue.map((op) => {
      const origin = origins.get(op.id)
      if (op.owner || !origin) return op
      const claimed = { ...op, ...origin }
      changes.set(op.id, claimed)
      return claimed
    })
    for (const op of unknown) if (!origins.has(op.id)) notOwned.add(`${who.account} ${op.id}`)
    save()
    notify()
  }

  // An update or delete that changed no rows is not an error to the server, but it can mean the
  // change was refused. It can also be a retry of one that did get through, its answer lost.
  const alreadyDone = async (op: OutboxOp, token?: string) => {
    if (op.kind === 'insert') return true
    // Nothing there to delete: good, as long as the account may still change its league
    if (op.kind === 'delete') return !op.league || exists('league_directory', { id: op.league, is_available: true }, token)
    // A swap moves its row out of its own filter. Any other update always finds its row again.
    return Object.keys(op.values).some((column) => column in op.match) && exists(op.table, { ...op.match, ...op.values }, token)
  }

  // A disabled account is refused everything, until it is enabled again
  const isDisabled = async ({ league }: OutboxOp, token?: string) => !!league
    && !(await exists('league_directory', { id: league, is_available: true }, token)) && exists('league_directory', { id: league }, token)

  // 'wait' is a change that can still succeed later: no signal, the login has expired, the account
  // is disabled, or the server is failing for now. Otherwise the server's reason for refusing it.
  const execute = async (op: OutboxOp, token?: string): Promise<'ok' | 'wait' | Omit<Refused, 'id' | 'at' | 'ops'>> => {
    try {
      const table = client.from(op.table, token)
      const { error, status, count } = await (op.kind === 'insert' ? table.insert(op.row)
        : op.kind === 'update' ? table.update(op.values).match(op.match)
        : table.delete().match(op.match))
      if (error ? op.kind === 'insert' && error.code === DUPLICATE_KEY : count !== 0 || await alreadyDone(op, token)) return 'ok'
      if (error && (canStillWork(status) || !isOnline())) return 'wait'
      if (await isDisabled(op, token)) return 'wait'
      return { status, code: error?.code, message: error ? error.message?.slice(0, 300) : 'No rows were changed' }
    } catch {
      return 'wait'
    }
  }

  // Normal sends and retries share one worker. Every caller waits for in-flight requests too.
  // False also means a change was refused during this drain: do not finish from its old score.
  // With an owner, only that account's changes count.
  const flush = (owner?: string): Promise<boolean> => {
    sync()
    if (!draining && pending(owner).length === 0) return Promise.resolve(true)
    return (draining ?? startDrain()).then((failed) =>
      pending(owner).length === 0 && !(owner === undefined ? failed.size > 0 : failed.has(owner)))
  }

  const startDrain = () => {
    flushing = true
    const failed = new Set<string | undefined>()
    // False when there is nothing more to send now
    const sendNext = async () => {
      // Another tab may have sent the next change since. Sending it again could put an old score
      // over a newer one, or bring back a goal that was undone there.
      sync()
      if (queue.length === 0 || !isOnline()) return false
      // Asked again for every change, and the request carries this very login: an account
      // switch, in this tab or another, can't send a change as someone else. Sent as another
      // account or a visitor, an insert is refused and an update or delete changes no rows
      // without an error: either way it would be lost. It waits for its own account instead.
      let who: Login | null
      try {
        who = await login()
        if (who) await claim(who)
      } catch { return false }
      if (!who) return false
      const { account, token } = who
      const op = queue.find((item) => item.owner === account)
      if (!op) return false
      const outcome = await execute(op, token)
      if (outcome === 'wait') return false
      const ids = new Set([op.id])
      if (outcome === 'ok') changes.set(op.id, null)
      else {
        failed.add(op.owner)
        // A refused goal must not be followed by its assist or score increase, even after
        // reopening the app. Unrelated actions can still be sent.
        const dependents = queue.filter((item) => item.dependsOn && ids.has(item.dependsOn) && ids.add(item.id))
        for (const batch of waiting) {
          if (batch.ids.has(op.id)) batch.failed = true
        }
        unsaved.set(op.id, { id: op.id, at: new Date().toISOString(), ...outcome, ops: [op, ...dependents] })
      }
      queue = queue.filter((item) => !ids.has(item.id))
      save()
      notify({ op, accepted: outcome === 'ok' })
      return true
    }
    const started = draining = Promise.resolve().then(async () => {
      try {
        while (await exclusive(sendNext)) { /* the next one */ }
        return failed
      } finally {
        flushing = false
        draining = null
        notify()
      }
    })
    notify()
    return started
  }

  // Another account is signed in, or another tab has changed what is saved: start from the saved
  // queue, as a reload would
  const reread = () => {
    sync()
    notify()
  }

  const runBatchOrQueue = (ops: OutboxOp[], origin: Origin = {}): Promise<'sent' | 'queued' | 'failed'> => {
    if (ops.length === 0) return Promise.resolve('sent')
    // Another account's waiting changes don't hold this one up
    const sendNow = isOnline() && (pending(origin.owner).length === 0 || draining !== null)
    // Save the whole action synchronously, before a request or another UI action can start.
    for (const [index, op] of ops.entries()) {
      const item = { ...op, ...origin, ...(index > 0 && !op.dependsOn ? { dependsOn: ops[index - 1].id } : {}) }
      queue.push(item)
      changes.set(item.id, item)
    }
    save()
    if (!sendNow) { notify(); return Promise.resolve('queued') }
    const batch = { ids: new Set(ops.map((op) => op.id)), failed: false }
    waiting.add(batch)
    if (draining) notify() // callers joining an active drain have just extended its queue
    const sent = flush(origin.owner)
    return sent.then(() => batch.failed ? 'failed' : queue.some((op) => batch.ids.has(op.id)) ? 'queued' : 'sent')
      .finally(() => { waiting.delete(batch) })
  }

  const runOrQueue = (op: OutboxOp, origin?: Origin) => runBatchOrQueue([op], origin)

  return {
    runOrQueue, runBatchOrQueue,
    flush, reread, pending,
    // Changes of other accounts wait on this phone; only that they do, nothing about them
    holdsOthers: (owner: string) => queue.some((op) => op.owner && op.owner !== owner),
    // What the server refused, until the coach has seen it. An old version's number can be
    // anyone's: it counts for every account until one has seen it.
    refused,
    rejected: (owner?: string) => refused(owner).reduce((n, item) => n + item.ops.length, oldRefusals()),
    // Whether the refused changes will still be here after the page is closed
    keepsRefused: (owner?: string) => persistent && ![...unsaved.values()].some((item) => ownerOf(item) === owner),
    // seen: those that were on the screen. One refused since then stays.
    dismissRejected: (owner?: string, seen = refused(owner)) => {
      const ids = new Set(seen.map((item) => item.id))
      for (const item of seen) {
        unsaved.delete(item.id)
        // Its changes can still be in the saved queue (see save)
        for (const op of item.ops) changes.set(op.id, null)
      }
      try {
        storage.setItem(refusedKey(owner), JSON.stringify(savedRefused(owner).filter((item) => !ids.has(item.id))))
        storage.setItem(OLD_REFUSALS_KEY, '0')
      } catch { /* storage blocked: they are shown again next time */ }
      save()
      notify()
    },
    isFlushing: () => flushing,
    isDurable: () => durable,
    subscribe: (l: (delivery?: Delivery) => void) => { listeners.add(l); return () => { listeners.delete(l) } },
  }
}

export type Outbox = ReturnType<typeof createOutbox>
