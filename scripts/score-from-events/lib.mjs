// Shared by check.mjs and mutate.mjs: the local server of stack.mjs, real logins, database sessions that
// can hold a lock open, and phones that run the app's own outbox. Refuses any other server.
import { execSync, spawn } from 'node:child_process'
import { randomUUID as id } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'

export const root = resolve(import.meta.dirname, '../..')
const MIGRATION = join(root, 'supabase/migrations/20261205000001_score_from_events.sql')
const ROLLBACK = join(import.meta.dirname, 'rollback.sql')

// The app's own files import each other without an extension
registerHooks({
  resolve: (name, from, next) => {
    try { return next(name, from) } catch (error) {
      if (!name.startsWith('.')) throw error
      return next(`${name}.ts`, from)
    }
  },
})

const status = JSON.parse(execSync(`supabase status -o json --workdir "${join(root, '.superpowers/score-stack')}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString())
const api = new URL(status.API_URL)
if (!['127.0.0.1', 'localhost'].includes(api.hostname) || api.port !== '57321') throw new Error(`Only for the local test stack, not ${api.origin}`)
const DB = 'supabase_db_sl-score-it'
const dbUrl = new URL(status.DB_URL)
if (!['127.0.0.1', 'localhost'].includes(dbUrl.hostname) || dbUrl.port !== '57322') throw new Error(`Only for the local test stack, not ${dbUrl.host}`)

export { id }
export const range = (n) => [...Array(n).keys()]
export const pick = (list) => list[Math.floor(Math.random() * list.length)]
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
    // Errors through the same pipe as the answers, so an error always arrives before the end marker
    this.psql = spawn('docker', ['exec', '-i', DB, 'sh', '-c', 'psql -U postgres -d postgres -Atq -v VERBOSITY=verbose 2>&1'])
    this.text = ''
    this.psql.stdout.on('data', (d) => { this.text += d })
    this.psql.stderr.on('data', (d) => { this.text += d })
  }
  async run(sql) {
    const end = `done-${id()}`
    this.text = ''
    this.psql.stdin.write(`${sql}\n;\n\\echo ${end}\n`)
    for (const start = Date.now(); !this.text.includes(end);) {
      if (Date.now() - start > 60_000) throw new Error(`no answer to: ${sql.slice(0, 200)}`)
      await sleep(3)
    }
    return this.text.slice(0, this.text.indexOf(end)).trim()
  }
  close() { this.psql.stdin.end('\\q\n') }
}
const watch = new Session()
export const closeAll = () => watch.close()
export const sqlText = (text) => watch.run(text)
export async function sql(text) {
  const answer = await watch.run(text)
  if (/ERROR/.test(answer)) { await watch.run('ROLLBACK'); throw new Error(answer.slice(0, 600)) }
  return answer
}
export const migrationText = () => readFileSync(process.env.MIGRATION ?? MIGRATION, 'utf8')
// In one transaction, as the Supabase CLI applies a migration (I4 checks that with the CLI itself)
export const install = () => sql(`BEGIN; ${migrationText()}; COMMIT`)
export const takeBack = () => sql(readFileSync(ROLLBACK, 'utf8'))
export const isInstalled = async () => (await sql(`SELECT count(*) FROM pg_proc WHERE proname = 'score_follows_goals'`)) === '1'
// psql that stops at the first error, statement by statement, each in its own transaction
export const psqlFile = (text) => {
  try { return { status: 0, output: execSync(`docker exec -i ${DB} psql -U postgres -d postgres -v ON_ERROR_STOP=1 -Atq`, { input: text, stdio: ['pipe', 'pipe', 'pipe'] }).toString() } }
  catch (error) { return { status: error.status, output: `${error.stdout}${error.stderr}` } }
}

// The Supabase CLI's own `db push`, as on the day it goes live, but to the local stack: a folder with the
// migrations the stack has and the one under test
export function pushFolder() {
  const work = join(root, '.superpowers', 'score-push')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(join(work, 'supabase'), { recursive: true })
  const stack = join(root, '.superpowers', 'score-stack', 'supabase')
  cpSync(join(stack, 'config.toml'), join(work, 'supabase', 'config.toml'))
  cpSync(join(stack, 'migrations'), join(work, 'supabase', 'migrations'), { recursive: true })
  cpSync(process.env.MIGRATION ?? MIGRATION, join(work, 'supabase', 'migrations', '20261205000001_score_from_events.sql'))
  return work
}
export const push = (work) => new Promise((done) => {
  // A shell, because the CLI is a .cmd file on Windows
  const cli = spawn(`supabase db push --db-url "${dbUrl.href}" --workdir "${work}" --yes`, { shell: true })
  let output = ''
  cli.stdout.on('data', (d) => { output += d }); cli.stderr.on('data', (d) => { output += d })
  cli.on('close', (status) => done({ status, output }))
})
export const history = () => sql(`SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '20261205000001'`).then(Number)
// Every object, right and comment of the app's schema, as text
export const schemaDump = () => execSync(`docker exec ${DB} pg_dump -U postgres -d postgres --schema-only -n public`, { maxBuffer: 2 ** 26 })
  .toString().replace(/^\\(un)?restrict .*$/gm, '')
export const deadlocks = async () => {
  await sql('SELECT pg_stat_force_next_flush()')
  return Number(await sql(`SELECT deadlocks FROM pg_stat_database WHERE datname = 'postgres'`))
}

// Until so many requests wait for a lock
export async function waiting(count) {
  for (let i = 0; i < 600; i++) {
    if (Number(await sql(`SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = 'postgres'`)) >= count) return
    await sleep(5)
  }
  throw new Error(`fewer than ${count} requests are waiting for a lock`)
}
// Starts each request only when the one before it waits for the locked match, then lets them go. They
// get the match in this order, so the test decides who is first.
export async function inOrder(matchId, starts) {
  const gate = new Session()
  await gate.run(`BEGIN; SELECT 1 FROM public.matches WHERE id = '${matchId}' FOR UPDATE`)
  const all = []
  try {
    for (const start of starts) { all.push(Promise.resolve(start())); await waiting(all.length) }
  } finally { await gate.run('COMMIT'); gate.close() }
  return Promise.all(all)
}

// ===== People and a booking

export async function newAccount(name, profile) {
  const email = `${name}-${id().slice(0, 8)}@test.invalid`
  const { user } = await ok(admin.auth.admin.createUser({ email, password: 'password-1', email_confirm: true }))
  if (profile) await ok(admin.from('admin_profiles').insert({ user_id: user.id, role: 'admin', email, display_name: name, max_leagues: 3, features: ['cards', 'swaps'], ...profile }))
  const { session } = await ok(client(status.ANON_KEY).auth.signInWithPassword({ email, password: 'password-1' }))
  return { user: user.id, token: session.access_token, db: client(status.ANON_KEY, session.access_token) }
}
export const connection = (account) => client(status.ANON_KEY, account.token)

// Three teams (green, blue, yellow) of two players, of whom the last is a guest; green plays blue
export async function newLeague(format = {}) {
  const owner = await newAccount('coach', {})
  const l = { owner, league: id(), session: id(), match: id(), teams: [id(), id(), id()], players: range(6).map(() => id()) }
  await ok(admin.from('leagues').insert({ id: l.league, owner_id: owner.user, name: 'Test', slug: `l-${id().slice(0, 8)}` }))
  await ok(admin.from('players').insert(l.players.map((player, i) => ({ id: player, name: `P${i}`, skill_rating: 3, position: 'MID', league_id: l.league, is_guest: i === 5 }))))
  await ok(admin.from('sessions').insert({ id: l.session, date: '2026-12-01', league_id: l.league, status: 'active', share_token: id(), ...format }))
  await ok(admin.from('teams').insert(l.teams.map((team, i) => ({ id: team, session_id: l.session, color: ['green', 'blue', 'yellow'][i] }))))
  await ok(admin.from('team_players').insert(l.players.map((player_id, i) => ({ team_id: l.teams[Math.floor(i / 2)], player_id }))))
  await newMatch(l, { id: l.match })
  return l
}
export async function newMatch(l, more = {}) {
  const row = { id: id(), session_id: l.session, match_number: 1, period: 1, team1_id: l.teams[0], team2_id: l.teams[1], queue: [l.teams[2]], waiting_team_id: l.teams[2], status: 'active', ...more }
  await ok(admin.from('matches').insert(row))
  return row.id
}
// Writes goals as an old database has them: without counting. `goals`: teams.
export async function seedGoals(l, matchId, goals) {
  const rows = goals.map((team, i) => ({ id: id(), match_id: matchId, player_id: l.players[l.teams.indexOf(team) * 2], team_id: team, event_type: 'goal', period: 1, elapsed_seconds: i }))
  const values = rows.map((r) => `('${r.id}','${r.match_id}','${r.player_id}','${r.team_id}','goal',${r.elapsed_seconds})`)
  if (values.length) await sql(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO public.match_events (id, match_id, player_id, team_id, event_type, elapsed_seconds, league_id) SELECT v.a::uuid, v.b::uuid, v.c::uuid, v.d::uuid, v.e::public.event_type, v.f, '${l.league}' FROM (VALUES ${values}) v(a,b,c,d,e,f); COMMIT`)
  return rows
}

export const matchRow = (matchId) => ok(admin.from('matches').select('*').eq('id', matchId).single())
export const eventsOf = (matchId) => ok(admin.from('match_events').select('*').eq('match_id', matchId).order('created_at'))
export const score = async (matchId) => { const m = await matchRow(matchId); return `${m.team1_score}-${m.team2_score}` }

// ===== A phone with the app of today: its own outbox, action builders and correction rules.
// With APP_SRC=<folder> the src/ of another version, such as the branch of a pull request.

const src = resolve(process.env.APP_SRC ?? join(root, 'src'))
const load = (file) => import(pathToFileURL(join(src, file)).href)
const { createOutbox } = await load('lib/outbox.ts')
const ops = await load('utils/pitchOps.ts')
const { recomputeResult, scoreFromGoals } = await load('utils/matchEdit.ts')
export const outboxVersion = /findOrigins/.test(readFileSync(join(src, 'lib/outbox.ts'), 'utf8')) ? 'the outbox of #89' : 'the outbox of main'

export function phone(l, matchId = l.match) {
  const db = connection(l.owner)
  const net = { online: true }
  const data = new Map()
  const sent = [] // status and rows changed of every request
  const send = async (query) => { const a = await query; sent.push({ status: a.status, count: a.count, code: a.error?.code }); if (sent.length === net.cutAfter) net.online = false; return a }
  const outbox = createOutbox({
    storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } },
    isOnline: () => net.online,
    // The next two are asked by the outbox of #89 only
    login: async () => ({ account: l.owner.user, token: l.owner.token }),
    exists: async (table, match) => (await ok(db.from(table).select('*').match(match))).length > 0,
    client: { from: (table) => ({
      insert: (row) => send(db.from(table).insert(row)),
      update: (values) => ({ match: (m) => send(db.from(table).update(values, { count: 'exact' }).match(m)) }),
      delete: () => ({ match: (m) => send(db.from(table).delete({ count: 'exact' }).match(m)) }),
    }) },
  })
  const from = { owner: l.owner.user, league: l.league }
  const common = (at) => ({ match: app.screen.match, clock: { elapsed_seconds: at, minute: Math.floor(at / 60) }, newId: id, now: new Date().toISOString() })
  const app = {
    db, net, outbox, sent, screen: null,
    refused: () => outbox.rejected(from.owner),
    pending: () => outbox.pending().length,
    // What the match screen last loaded; like the app, it isn't told about other phones
    look: async () => { app.screen = { match: await matchRow(matchId), events: await eventsOf(matchId) } },
    run: (list) => {
      // The app shows its own change at once (overlayPending)
      for (const op of list) {
        if (op.table === 'matches') app.screen.match = { ...app.screen.match, ...op.values }
        if (op.table === 'match_events' && op.kind === 'insert') app.screen.events.push(op.row)
      }
      return outbox.runBatchOrQueue(list, from)
    },
    goal: (player, team, at = 60, assist) => app.run(ops.goalOps({ ...common(at), scorerId: player, scorerTeamId: team, assisterId: assist })),
    ownGoal: (player, creditedTeamId) => app.run(ops.ownGoalOps({ ...common(60), playerId: player, creditedTeamId })),
    card: (player, team) => app.run(ops.cardOps({ ...common(60), playerId: player, teamId: team, cardType: 'yellow_card', suspensionMinutes: null })),
    swap: (p1, t1, p2, t2) => app.run(ops.swapOps({ ...common(60), p1: { id: p1, teamId: t1 }, p2: { id: p2, teamId: t2 } })),
    undo: (event) => app.run(ops.undoOps({ match: app.screen.match, event, events: app.screen.events, newId: id })),
    clock: (values) => app.run([{ id: id(), kind: 'update', table: 'matches', match: { id: matchId }, values }]),
    start: () => app.clock({ timer_started_at: new Date().toISOString(), timer_status: 'running', status: 'active' }),
    pause: (seconds) => app.clock({ timer_elapsed_seconds: seconds, timer_status: 'paused', timer_started_at: null }),
    // useMatchData.load: puts a score right that disagrees with the goals, unless the match is over
    reload: async () => {
      await app.look()
      const { match: m, events } = app.screen
      const real = scoreFromGoals(m, events)
      if (m.status === 'completed' || (real.team1_score === m.team1_score && real.team2_score === m.team2_score)) return
      await db.from('matches').update(real).eq('id', m.id).eq('team1_score', m.team1_score).eq('team2_score', m.team2_score).neq('status', 'completed')
      await app.look()
    },
    // MatchTrackerPage.finishMatch
    finish: (winner, more = {}) => db.rpc('finish_match', {
      p_match_id: matchId, p_is_draw: false, p_winner_team_id: winner, p_draw_resolved_by: null, p_penalties_team1: null, p_penalties_team2: null,
      p_elapsed_seconds: 420, p_period_seconds: [420], p_next_team1: winner, p_next_team2: l.teams[2], p_next_queue: [l.teams.find((t) => t !== winner && t !== l.teams[2])], ...more,
    }).then((answer) => answer),
  }
  return app
}

// SessionDetailPage: its requests for correcting a finished match, with the app's own recomputeResult
export function sessionPage(l, format = { penalties: false, draw_rule: 'stay' }, db = connection(l.owner)) {
  const page = {
    // Read and write are apart, so a test can put something in between
    readResult: async (matchId) => recomputeResult(await matchRow(matchId), await ok(db.from('match_events').select('event_type, team_id').eq('match_id', matchId)), format),
    saveResult: (matchId, result) => ok(db.from('matches').update(result).eq('id', matchId)),
    sync: async (matchId) => page.saveResult(matchId, await page.readResult(matchId)),
    insertGoal: (matchId, teamId, scorer, type = 'goal') => ok(db.from('match_events').insert({ match_id: matchId, period: 1, player_id: scorer, team_id: teamId, event_type: type }).select().single()),
    addGoal: async (matchId, teamId, scorer, assister, type) => {
      const goal = await page.insertGoal(matchId, teamId, scorer, type)
      if (assister) await ok(db.from('match_events').insert({ match_id: matchId, period: 1, player_id: assister, team_id: teamId, event_type: 'assist', related_event_id: goal.id }))
      await page.sync(matchId)
      return goal
    },
    removeGoal: async (matchId, goalId) => {
      await ok(db.from('match_events').delete().eq('related_event_id', goalId))
      await ok(db.from('match_events').delete().eq('id', goalId))
      await page.sync(matchId)
    },
    setWinner: (matchId, teamId) => ok(db.from('matches').update({ winner_team_id: teamId }).eq('id', matchId)),
  }
  return page
}

// ===== Tests

const results = []
const only = process.env.ONLY?.split(',')
export async function test(name, run) {
  const key = name.split(' ')[0]
  if (only && !only.includes(key)) return
  const start = Date.now()
  let note, passed = true
  try { note = await run() } catch (error) { passed = false; note = String(error.message).slice(0, 700) }
  results.push({ key, passed })
  console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}  (${Date.now() - start} ms)${note ? `\n       ${note.replace(/\n/g, '\n       ')}` : ''}`)
}
export function finish() {
  const failed = results.filter((r) => !r.passed).map((r) => r.key)
  console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `; FAILED: ${failed.join(' ')}` : ''}`)
  closeAll()
  setTimeout(() => process.exit(failed.length ? 1 : 0), 300)
}
