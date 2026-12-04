// Changes made at the pitch (goals, cards, swaps, undo, clock) go through this outbox: they are
// sent straight away when possible, otherwise kept on the phone and sent in order later.

import { OUTBOX_KEY as KEY, parseChanges } from './savedChanges'

type Row = Record<string, unknown>

// Whose change it is, and in which league. Only the league's owner can change it (the security
// rules), and a league never gets another owner, so the league on the screen says who that is: at
// once, offline, with an expired login, and even just after another tab signed in as someone else.
export interface Origin { owner?: string; league?: string }

// Without an owner: saved by an app version from before changes had one (see claim)
export type OutboxOp = (
  | { id: string; kind: 'insert'; table: string; row: Row }
  | { id: string; kind: 'update'; table: string; values: Row; match: Row }
  | { id: string; kind: 'delete'; table: string; match: Row }
) & { dependsOn?: string } & Origin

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

const REJECTED_KEY = 'scoreleader.outbox.rejected'
const DUPLICATE_KEY = '23505'
const UNAUTHORIZED = 401
// A timeout, rate limit or server outage never means the saved change is invalid.
const isTemporary = (status: number) => status === 408 || status === 429 || status >= 500
// The request never arrived, the login has expired, or the server is failing for now
export const canStillWork = (status: number) => status === 0 || status === UNAUTHORIZED || isTemporary(status)

export function createOutbox({
  client, storage, isOnline, persistent = true,
  login = async () => ({}), exists = async () => true, findOrigins = async () => new Map(),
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
  persistent?: boolean
}) {
  let durable = persistent
  const read = () => parseChanges(storage.getItem(KEY)) as OutboxOp[]
  let queue: OutboxOp[] = []
  try { queue = read() } catch { durable = false }
  // Saved changes the server refused while they were being sent, until the admin has seen the
  // warning: counted for each account. The count under undefined has no known owner.
  const refusals = new Map<string | undefined, number>()
  const refusalsKey = (owner?: string) => owner ? `${REJECTED_KEY}.${owner}` : REJECTED_KEY
  const refusalsOf = (owner?: string) => {
    if (!refusals.has(owner)) {
      let n = 0
      try { n = Number(storage.getItem(refusalsKey(owner))) || 0 } catch { /* storage blocked */ }
      refusals.set(owner, n)
    }
    return refusals.get(owner)!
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

  // Changes without an owner that an account turned out not to own, as 'account op'
  const notOwned = new Set<string>()
  // The waiting changes of one account. One without an owner still counts for everyone until the
  // server has been asked, so a coach who updates the app at the pitch keeps seeing his goals.
  const pending = (owner?: string) => queue.filter((op) =>
    owner === undefined || op.owner === owner || (!op.owner && !notOwned.has(`${owner} ${op.id}`)))

  const setRejected = (owner: string | undefined, n: number) => {
    refusals.set(owner, n)
    try { storage.setItem(refusalsKey(owner), String(n)) } catch { /* storage full or blocked */ }
  }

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

  // 'wait' is a change that can still succeed later: no signal, the login has expired, or the
  // server is failing for now
  const execute = async (op: OutboxOp, token?: string): Promise<'ok' | 'wait' | 'failed'> => {
    let res: Result
    try {
      const table = client.from(op.table, token)
      res = await (op.kind === 'insert' ? table.insert(op.row)
        : op.kind === 'update' ? table.update(op.values).match(op.match)
        : table.delete().match(op.match))
      if (!res.error && res.count === 0 && !(await alreadyDone(op, token))) return 'failed'
    } catch {
      return 'wait'
    }
    if (!res.error || (op.kind === 'insert' && res.error.code === DUPLICATE_KEY)) {
      return 'ok'
    }
    return canStillWork(res.status) || !isOnline() ? 'wait' : 'failed'
  }

  // Normal sends and retries share one worker. Every caller waits for in-flight requests too.
  // False also means a change was refused during this drain: do not finish from its old score.
  // With an owner, only that account's changes count.
  const flush = (owner?: string): Promise<boolean> => {
    if (!draining && pending(owner).length === 0) { save(); return Promise.resolve(true) }
    return (draining ?? startDrain()).then((refused) =>
      pending(owner).length === 0 && !(owner === undefined ? refused.size > 0 : refused.has(owner)))
  }

  const startDrain = () => {
    flushing = true
    save() // storage may have become available since the edit was made
    const refused = new Set<string | undefined>()
    const drain = async () => {
      while (queue.length > 0 && isOnline()) {
        // Asked again for every change, and the request carries this very login: an account
        // switch, in this tab or another, can't send a change as someone else. Sent as another
        // account or a visitor, an insert is refused and an update or delete changes no rows
        // without an error: either way it would be lost. It waits for its own account instead.
        let who: Login | null
        try {
          who = await login()
          if (who) await claim(who)
        } catch { break }
        if (!who) break
        const { account, token } = who
        const op = queue.find((item) => item.owner === account)
        if (!op) break
        const outcome = await execute(op, token)
        if (outcome === 'wait') break
        const ids = new Set([op.id])
        if (outcome === 'failed') {
          refused.add(op.owner)
          // A refused goal must not be followed by its assist or score increase, even after
          // reopening the app. Unrelated actions can still be sent.
          for (const item of queue) {
            if (item.dependsOn && ids.has(item.dependsOn)) ids.add(item.id)
          }
          for (const batch of waiting) {
            if (batch.ids.has(op.id)) batch.failed = true
          }
          setRejected(op.owner, refusalsOf(op.owner) + ids.size)
        }
        queue = queue.filter((item) => !ids.has(item.id))
        for (const id of ids) changes.set(id, null)
        save()
        notify({ op, accepted: outcome === 'ok' })
      }
      return refused
    }
    const started = draining = Promise.resolve().then(async () => {
      try {
        return await drain()
      } finally {
        flushing = false
        draining = null
        notify()
      }
    })
    notify()
    return started
  }

  // Another account is signed in: start from the saved queue, as a reload would. Another tab may
  // have sent some of its changes meanwhile, or left some behind.
  const reread = () => {
    save()
    try {
      if (changes.size > 0 || storage.getItem(KEY) === null) return // not all of it could be saved
      queue = read()
    } catch { return }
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
    // A count from before accounts were kept apart can be anyone's: shown until someone has seen it
    rejected: (owner?: string) => refusalsOf(undefined) + (owner ? refusalsOf(owner) : 0),
    dismissRejected: (owner?: string) => {
      for (const account of owner ? [undefined, owner] : [undefined, ...refusals.keys()]) setRejected(account, 0)
      notify()
    },
    isFlushing: () => flushing,
    isDurable: () => durable,
    subscribe: (l: (delivery?: Delivery) => void) => { listeners.add(l); return () => { listeners.delete(l) } },
  }
}

export type Outbox = ReturnType<typeof createOutbox>
