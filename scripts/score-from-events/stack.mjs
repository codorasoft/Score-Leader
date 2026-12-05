// Starts and removes the throwaway local Supabase that check.mjs and mutate.mjs run on. Needs Docker.
//   node scripts/score-from-events/stack.mjs up|down
// It copies supabase/ to the git-ignored .superpowers/, gives the copy its own project name and ports
// (573xx) and starts only that copy. It never links to or contacts a hosted project.
import { execSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const PROJECT = 'sl-score-it'
const root = resolve(import.meta.dirname, '../..')
const work = join(root, '.superpowers', 'score-stack')
const copy = join(work, 'supabase')
// A shell, because the CLI is a .cmd file on Windows
const cli = (args) => execSync(`supabase ${args} --workdir "${work}"`, { stdio: 'inherit' })

function up() {
  if (existsSync(copy)) throw new Error(`${copy} is there already: run "down" first`)
  cpSync(join(root, 'supabase'), copy, { recursive: true, filter: (path) => !['.temp', 'functions', 'tests'].includes(basename(path)) })

  const file = join(copy, 'config.toml')
  const off = ['studio', 'local_smtp', 'edge_runtime', 'analytics']
  let section = ''
  const config = readFileSync(file, 'utf8').split(/\r?\n/).map((line) => {
    section = /^\[(.+)\]$/.exec(line)?.[1] ?? section
    if (line.startsWith('project_id')) return `project_id = "${PROJECT}"`
    if (line.startsWith('enabled = true') && off.includes(section)) return 'enabled = false'
    // The tests sign in many times in a minute
    if (line.startsWith('sign_in_sign_ups')) return 'sign_in_sign_ups = 1000'
    return line.replace(/^((?:shadow_|inspector_)?port = )\d*(\d\d)$/, '$1573$2')
  }).filter((line) => !line.startsWith('[functions.') && !line.startsWith('verify_jwt'))
  writeFileSync(file, config.join('\n'))

  // 20261006000001_tenancy_schema.sql hands the first league to an account that must exist already
  const tenancy = readFileSync(join(copy, 'migrations', '20261006000001_tenancy_schema.sql'), 'utf8')
  const email = /WHERE email = '([^']+)'/.exec(tenancy)[1]
  writeFileSync(join(copy, 'migrations', '20261006000000_local_only_account.sql'),
    `INSERT INTO auth.users (id, email, aud, role) VALUES (gen_random_uuid(), '${email}', 'authenticated', 'authenticated');\n`)
  // check.mjs installs this one itself, to compare with the database before it
  rmSync(join(copy, 'migrations', '20261205000001_score_from_events.sql'))

  cli('start -x studio,postgres-meta,mailpit,logflare,vector,edge-runtime,imgproxy,supavisor,storage-api')
}

function down() {
  if (!existsSync(copy)) throw new Error('not started from here')
  const name = /^project_id = "(.+)"$/m.exec(readFileSync(join(copy, 'config.toml'), 'utf8'))?.[1]
  if (name !== PROJECT) throw new Error(`refusing to stop "${name}"`)
  cli('stop --no-backup')
  rmSync(work, { recursive: true })
}

const job = { up, down }[process.argv[2]]
if (!job) throw new Error('up or down?')
job()
