// PROTOTYPE, NOT DEPLOYED. Shared by today.mjs, check.mjs and earlier-commands.check.mjs: the local server, real logins, database
// sessions that can hold a lock open, and a match to play with. Works only with the throwaway stack
// of stack.mjs on this computer.
import { execSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { randomUUID as id } from 'node:crypto'
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'

// The app's own files import each other without an extension
registerHooks({
  resolve: (name, from, next) => {
    try { return next(name, from) } catch (error) {
      if (!name.startsWith('.')) throw error
      return next(`${name}.ts`, from)
    }
  },
})

const root = resolve(import.meta.dirname, '../../../..')
const status = JSON.parse(execSync(`supabase status -o json --workdir "${resolve(root, '.superpowers/sync-stack')}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())
const api = new URL(status.API_URL)
if (!['127.0.0.1', 'localhost'].includes(api.hostname) || api.port !== '56421') throw new Error(`Only for the local prototype stack, not ${api.origin}`)
const DB = 'supabase_db_sl-sync-it'

export { id }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const client = (key, token) => createClient(api.origin, key, {
  auth: { persistSession: false, autoRefreshToken: false, storageKey: id() },
  ...(token && { accessToken: async () => token }),
})
export const admin = client(status.SERVICE_ROLE_KEY)
export const visitor = () => client(status.ANON_KEY)
export const ok = async (query) => {
  const { data, error } = await query
  if (error) throw new Error(`${error.code} ${error.message}`)
  return data
}

// ===== Database sessions, for transactions held open on purpose

export class Session {
  constructor() {
    this.psql = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-v', 'VERBOSITY=verbose'])
    this.text = ''
    this.psql.stdout.on('data', (d) => { this.text += d })
    this.psql.stderr.on('data', (d) => { this.text += d })
  }
  async run(sql) {
    const end = `done-${id()}`
    this.text = ''
    this.psql.stdin.write(`${sql}\n;\n\\echo ${end}\n`)
    for (const start = Date.now(); !this.text.includes(end);) {
      if (Date.now() - start > 30_000) throw new Error(`no answer to: ${sql.slice(0, 200)}`)
      await sleep(5)
    }
    return this.text.slice(0, this.text.indexOf(end)).trim()
  }
  // As a signed-in account, with the row-level rules
  as(user) {
    return this.run(`SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: user, role: 'authenticated' })}', true)`)
  }
  close() { this.psql.stdin.end('\\q\n') }
}
const watch = new Session()
export const sql = (text) => watch.run(text)
export const closeAll = () => watch.close()
export async function install(file) {
  const answer = await sql(`BEGIN; ${readFileSync(resolve(import.meta.dirname, file), 'utf8')}; COMMIT; NOTIFY pgrst, 'reload schema'`)
  if (/ERROR/.test(answer)) { closeAll(); throw new Error(`${file}: ${answer}`) }
  await sleep(1500)
}
// Every object, right and comment of the app's schema, as text
export const schemaDump = () => execSync(`docker exec ${DB} pg_dump -U postgres -d postgres --schema-only -n public`, { maxBuffer: 2 ** 26 })
  .toString().replace(/^\\(un)?restrict .*$/gm, '')

// Requests started while another transaction holds a lock all wait for it and are then let go at once
export async function waitingForLock(count) {
  for (let i = 0; i < 400; i++) {
    const n = Number(await sql(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'`))
    if (n >= count) return
    await sleep(10)
  }
  throw new Error(`fewer than ${count} requests are waiting for a lock`)
}
// Runs `start` (which returns promises) while the match row is locked, until at least two of them wait
export async function together(matchId, start) {
  const gate = new Session()
  await gate.run(`BEGIN; SELECT 1 FROM public.matches WHERE id = '${matchId}' FOR UPDATE`)
  const all = Promise.allSettled(start())
  try { await waitingForLock(2) } finally { await gate.run('COMMIT'); gate.close() }
  const answers = await all
  for (const { reason } of answers) if (reason) throw reason
  return answers.map(({ value }) => value)
}

// ===== People and a match

export async function newAccount(name, profile) {
  const email = `${name}-${id().slice(0, 8)}@test.invalid`
  const { user } = await ok(admin.auth.admin.createUser({ email, password: 'password-1', email_confirm: true }))
  if (profile) await ok(admin.from('admin_profiles').insert({ user_id: user.id, role: 'admin', email, display_name: name, max_leagues: 3, features: ['cards', 'swaps'], ...profile }))
  const { session } = await ok(client(status.ANON_KEY).auth.signInWithPassword({ email, password: 'password-1' }))
  return { user: user.id, token: session.access_token }
}
// One signed-in phone: its own connection and its own device id
export const phone = (account) => ({ ...account, device: id(), db: client(status.ANON_KEY, account.token) })

// Three teams (green, blue, yellow) of two players; green plays blue
export async function newLeague(format = {}) {
  const owner = await newAccount('coach', {})
  const l = { owner, league: id(), session: id(), match: id(), teams: [id(), id(), id()], players: [id(), id(), id(), id(), id(), id()] }
  await ok(admin.from('leagues').insert({ id: l.league, owner_id: owner.user, name: 'Test', slug: `l-${id().slice(0, 8)}` }))
  await ok(admin.from('players').insert(l.players.map((player, i) => ({ id: player, name: `P${i}`, skill_rating: 3, position: 'MID', league_id: l.league }))))
  await ok(admin.from('sessions').insert({ id: l.session, date: '2026-12-01', league_id: l.league, status: 'active', share_token: id(), ...format }))
  await ok(admin.from('teams').insert(l.teams.map((team, i) => ({ id: team, session_id: l.session, color: ['green', 'blue', 'yellow'][i] }))))
  await ok(admin.from('team_players').insert(l.players.map((player_id, i) => ({ team_id: l.teams[Math.floor(i / 2)], player_id }))))
  await ok(admin.from('matches').insert({ id: l.match, session_id: l.session, match_number: 1, period: 1, team1_id: l.teams[0], team2_id: l.teams[1], queue: [l.teams[2]], waiting_team_id: l.teams[2] }))
  return l
}
export const matchRow = (matchId) => ok(admin.from('matches').select('*').eq('id', matchId).single())
export const eventsOf = (matchId) => ok(admin.from('match_events').select('*').eq('match_id', matchId).order('created_at'))
export const teamOf = async (player) => (await ok(admin.from('team_players').select('team_id').eq('player_id', player))).map((r) => r.team_id)
export const score = async (matchId) => { const m = await matchRow(matchId); return `${m.team1_score}-${m.team2_score}` }

// ===== A phone running the web app of today: the app's own outbox and action builders

const { createOutbox } = await import(process.env.OUTBOX_FILE ? pathToFileURL(resolve(process.env.OUTBOX_FILE)).href : '../../../../src/lib/outbox.ts')
const ops = await import('../../../../src/utils/pitchOps.ts')
const { scoreFromGoals } = await import('../../../../src/utils/matchEdit.ts')

export function webApp(account, l) {
  const db = client(status.ANON_KEY, account.token)
  const net = { online: true }
  const data = new Map()
  const sent = []
  const send = async (query) => { const answer = await query; sent.push(answer.status); if (sent.length === net.cutAfter) net.online = false; return answer }
  const outbox = createOutbox({
    storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } },
    isOnline: () => net.online,
    // For the newer outbox of PR #89, which asks whose login it is
    login: async () => ({ account: account.user, token: account.token }),
    // and whether a row is there when an update or delete changed none
    exists: async (table, match) => (await ok(db.from(table).select('*').match(match))).length > 0,
    client: { from: (table) => ({
      insert: (row) => send(db.from(table).insert(row)),
      update: (values) => ({ match: (m) => send(db.from(table).update(values, { count: 'exact' }).match(m)) }),
      delete: () => ({ match: (m) => send(db.from(table).delete({ count: 'exact' }).match(m)) }),
    }) },
  })
  const from = process.env.OUTBOX_FILE ? { owner: account.user, league: l.league } : undefined
  const app = {
    db, net, outbox, sent, screen: null,
    refused: () => outbox.rejected(from?.owner),
    // What the match screen last loaded; like the app, it isn't told about other phones
    look: async () => { app.screen = { match: await matchRow(l.match), events: await eventsOf(l.match) } },
    common: (at = 60) => ({ match: app.screen.match, clock: { elapsed_seconds: at, minute: Math.floor(at / 60) }, newId: id, now: new Date().toISOString() }),
    run: (list) => {
      // The app shows its own change at once (overlayPending)
      for (const op of list) {
        if (op.table === 'matches') app.screen.match = { ...app.screen.match, ...op.values }
        if (op.table === 'match_events' && op.kind === 'insert') app.screen.events.push(op.row)
      }
      return outbox.runBatchOrQueue(list, from)
    },
    goal: (player, team, at, assist) => app.run(ops.goalOps({ ...app.common(at), scorerId: player, scorerTeamId: team, assisterId: assist })),
    card: (player, team) => app.run(ops.cardOps({ ...app.common(), playerId: player, teamId: team, cardType: 'yellow_card', suspensionMinutes: null })),
    swap: (p1, t1, p2, t2) => app.run(ops.swapOps({ ...app.common(), p1: { id: p1, teamId: t1 }, p2: { id: p2, teamId: t2 } })),
    undo: (event) => app.run(ops.undoOps({ match: app.screen.match, event, events: app.screen.events, newId: id })),
    clock: (values) => app.run([{ id: id(), kind: 'update', table: 'matches', match: { id: l.match }, values }]),
    start: (at) => app.clock({ timer_started_at: new Date(at).toISOString(), timer_status: 'running', status: 'active' }),
    // useMatchData.load: puts a score right that disagrees with the goals, unless the match is over
    reload: async () => {
      await app.look()
      const { match: m, events } = app.screen
      const real = scoreFromGoals(m, events)
      if (m.status === 'completed' || (real.team1_score === m.team1_score && real.team2_score === m.team2_score)) return
      await db.from('matches').update(real).eq('id', m.id).eq('team1_score', m.team1_score).eq('team2_score', m.team2_score).neq('status', 'completed')
      await app.look()
    },
    // The same actions with the functions of 2-interim.sql, through the same outbox: an insert into
    // 'rpc/<name>' is the call
    call: (name, args) => outbox.runBatchOrQueue([{ id: id(), kind: 'insert', table: `rpc/${name}`, row: args }], from),
    swapNew: (p1, t1, p2, t2, swapId = id()) => app.call('swap_players', {
      p_swap_id: swapId, p_match_id: l.match, p_player_a: p1, p_team_a: t1, p_player_b: p2, p_team_b: t2, p_period: 1, p_elapsed_seconds: 60, p_at: new Date().toISOString() }),
    undoNew: (eventId) => app.call('undo_match_event', { p_match_id: l.match, p_event_id: eventId }),
    clockNew: (values) => {
      const clock = ({ period, timer_status, timer_started_at, timer_elapsed_seconds, period_seconds }) => ({ period, timer_status, timer_started_at, timer_elapsed_seconds, period_seconds })
      const seen = clock(app.screen.match)
      app.screen.match = { ...app.screen.match, ...values }
      return app.call('set_match_clock', { p_match_id: l.match, p_seen: seen, p_new: clock(app.screen.match) })
    },
    endNew: async (winner, more = {}) => {
      const { team1_score, team2_score } = app.screen.match
      return ok(db.rpc('end_match', { p_match_id: l.match, p_seen_score1: team1_score, p_seen_score2: team2_score, p_result: {
        is_draw: false, winner_team_id: winner, timer_elapsed_seconds: 420, period_seconds: [420],
        next_team1: winner, next_team2: l.teams[2], next_queue: [l.teams.find((t) => t !== winner && t !== l.teams[2])], ...more } }))
    },
    finish: (winner, more = {}) => db.rpc('finish_match', {
      p_match_id: l.match, p_is_draw: false, p_winner_team_id: winner, p_draw_resolved_by: null, p_penalties_team1: null, p_penalties_team2: null,
      p_elapsed_seconds: 420, p_period_seconds: [420], p_next_team1: winner, p_next_team2: l.teams[2], p_next_queue: [l.teams.find((t) => t !== winner && t !== l.teams[2])], ...more,
    }),
  }
  return app
}

// ===== Claims

const results = []
export async function claim(name, test) {
  const start = Date.now()
  try { const note = await test(); results.push([name, 'held', note ?? '']) } catch (error) { results.push([name, 'DID NOT HOLD', String(error.message).slice(0, 600)]) }
  const [, verdict, note] = results.at(-1)
  console.log(`${verdict === 'held' ? 'held        ' : verdict} ${name}${note ? `\n               ${note.replace(/\n/g, '\n               ')}` : ''}  (${Date.now() - start} ms)`)
}
export function finish() {
  const failed = results.filter(([, verdict]) => verdict !== 'held').length
  console.log(`\n${results.length - failed} of ${results.length} held`)
  closeAll()
  setTimeout(() => process.exit(failed ? 1 : 0), 300)
}
