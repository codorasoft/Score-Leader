// Runs, on this computer, the checks GitHub would run for what you changed, so the pull request is pushed once and CI only confirms.
//
//   npm run verify                      what changed against origin/main: the web checks, the referee app's checks, both, or neither
//   npm run verify:quick                the fast version while editing: incremental tsc, lint of the changed files, tests that import them
//   npm run verify -- --base HEAD~3     compare with another commit instead of origin/main
//   npm run verify -- --plan            only say what would run
//   npm run verify -- --all             ignore the diff and run everything
//
// It never runs Gradle, Xcode, Docker or Supabase: where those are worth it, it says so at the end. See docs/local-development.md.
// Which files make a referee-app run, and which changes need the native builds, are read from .github/workflows/referee.yml,
// so the two cannot drift apart (scripts/verify.test.ts reads the real file).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// A git-style glob: * stays inside a folder, ** crosses folders
export function globToRegExp(glob: string): RegExp {
  const source = glob
    .split('**')
    .map((part) => part.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '[^/]*'))
    .join('.*')
  return new RegExp(`^${source}$`)
}

// The `paths:` list that the workflow's trigger shares with its push trigger (`paths: &paths`)
export function parseWorkflowPaths(workflow: string): string[] {
  const lines = workflow.split(/\r?\n/)
  const start = lines.findIndex((line) => /^\s*paths:\s*&paths\s*$/.test(line))
  if (start < 0) throw new Error('referee.yml has no "paths: &paths" list any more; update scripts/verify.ts')
  const paths: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue
    const item = /^\s*-\s*'([^']+)'\s*$/.exec(line)
    if (!item) break
    paths.push(item[1])
  }
  if (paths.length === 0) throw new Error('referee.yml: the "paths: &paths" list is empty; update scripts/verify.ts')
  return paths
}

// The folders and files of apps/referee that cannot break a native build, from the "Are the native builds needed?" step's git diff
export function parseNativeExclusions(workflow: string): string[] {
  const line = workflow.split(/\r?\n/).find((l) => l.includes('git diff --quiet HEAD^1 HEAD'))
  const found = line ? [...line.matchAll(/':!([^']+)'/g)].map((m) => m[1]) : []
  if (found.length === 0) throw new Error('referee.yml: the native-build check changed shape; update scripts/verify.ts')
  return found
}

// A git pathspec relative to apps/referee: a folder or file, or a glob in which * also crosses folders
function pathspecMatches(spec: string, rel: string): boolean {
  if (spec.includes('*')) return new RegExp(`^${spec.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '.*')}$`).test(rel)
  return rel === spec || rel.startsWith(`${spec}/`)
}

const REFEREE = 'apps/referee/'
const REFEREE_WORKFLOW = '.github/workflows/referee.yml'

export function needsNativeBuild(files: string[], exclusions: string[]): boolean {
  return files.some((file) => {
    if (file === REFEREE_WORKFLOW) return true
    if (!file.startsWith(REFEREE)) return false
    const rel = file.slice(REFEREE.length)
    return !exclusions.some((spec) => pathspecMatches(spec, rel))
  })
}

// Files that cannot change what the web app's checks see: the mobile app (own workflow), documents, and the referee workflow
function isWebFile(file: string): boolean {
  return !(file.startsWith('apps/') || file.startsWith('docs/') || file.endsWith('.md') || file === REFEREE_WORKFLOW)
}

const DB_PATHS = [/^supabase\/(migrations|tests)\//, /^supabase\/config\.toml$/, /^scripts\/(score-from-events\/|outboxRealServer\.mjs$|rehearse\.sh$)/]

export type Plan = {
  files: string[]
  web: boolean
  referee: boolean
  native: boolean
  database: string[]
  otherWorkflows: string[]
}

export function makePlan(files: string[], workflow: string): Plan {
  const refereeGlobs = parseWorkflowPaths(workflow).map(globToRegExp)
  return {
    files,
    web: files.some(isWebFile),
    referee: files.some((file) => refereeGlobs.some((glob) => glob.test(file))),
    native: needsNativeBuild(files, parseNativeExclusions(workflow)),
    database: files.filter((file) => DB_PATHS.some((p) => p.test(file))),
    otherWorkflows: files.filter((file) => file.startsWith('.github/') && file !== REFEREE_WORKFLOW),
  }
}

type Step = { name: string; command: string; cwd: string }

const LINTABLE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const TESTABLE = /^(src|scripts|supabase\/functions)\/.*\.(ts|tsx)$/
const MAX_ARGS = 100

function quote(files: string[]): string {
  return files.map((file) => JSON.stringify(file)).join(' ')
}

export function makeSteps(plan: Plan, root: string, quick: boolean, exists: (file: string) => boolean = existsSync): Step[] {
  const steps: Step[] = []
  const referee = resolve(root, 'apps/referee')
  if (plan.web) {
    if (!quick) {
      steps.push(
        { name: 'web typecheck', command: 'npm run typecheck', cwd: root },
        { name: 'web lint', command: 'npm run lint', cwd: root },
        { name: 'web tests', command: 'npm test', cwd: root },
        { name: 'web build', command: 'npx vite build', cwd: root },
      )
    } else {
      const webFiles = plan.files.filter((file) => isWebFile(file) && exists(resolve(root, file)))
      const lint = webFiles.filter((file) => LINTABLE.test(file))
      const related = webFiles.filter((file) => TESTABLE.test(file))
      steps.push({ name: 'web typecheck', command: 'npm run typecheck', cwd: root })
      if (lint.length > MAX_ARGS) steps.push({ name: 'web lint (all)', command: 'npm run lint', cwd: root })
      else if (lint.length > 0) steps.push({ name: `web lint (${lint.length} files)`, command: `npx oxlint --deny-warnings ${quote(lint)}`, cwd: root })
      if (related.length > MAX_ARGS) steps.push({ name: 'web tests (all)', command: 'npm test', cwd: root })
      else if (related.length > 0) steps.push({ name: `web tests (related to ${related.length} files)`, command: `npx vitest related --run ${quote(related)}`, cwd: root })
    }
  }
  if (plan.referee) {
    steps.push({ name: 'referee check', command: 'npm run check', cwd: referee })
    if (!quick) steps.push({ name: 'referee expo export', command: 'npx expo export --platform android --platform ios', cwd: referee })
  }
  return steps
}

// The test project every check runs against: the same dummy values as .github/workflows/ci.yml. Vite and Vitest give variables
// already set in the process priority over .env files, so these win over a worktree's .env (which points at production).
export const TEST_SUPABASE = { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'dummy-key' } as const

// Variables that could point a check at a real project or carry its keys (.env.zurich.local, a sourced shell, the CLI): never passed on
const NOT_PASSED_ON = /SUPABASE|ZURICH|VAPID|MORNING_PUSH|OUTBOX_|SUPERADMIN|SERVICE_ROLE|ANTHROPIC|DATABASE_URL|^PG[A-Z]/i

// The environment of every step: this shell's, minus anything that reaches a real database, plus the test project, always
export function isolatedEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(parent)) if (!NOT_PASSED_ON.test(name)) env[name] = value
  return { ...env, ...TEST_SUPABASE, EXPO_NO_TELEMETRY: '1', CI: '1' }
}

function git(args: string[], root: string): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${(result.stderr || result.error?.message || '').trim()}`)
  return result.stdout
}

// What differs from where this branch left the base: its commits, the edits not committed yet, and the files not added yet
export function changedFiles(root: string, base: string): string[] {
  let from = base
  try {
    from = git(['merge-base', base, 'HEAD'], root).trim()
  } catch {
    throw new Error(`Cannot find "${base}". Run "git fetch origin", or pass another one with --base <commit>.`)
  }
  const tracked = git(['diff', '--name-only', '--no-renames', from], root).split('\n')
  const untracked = git(['ls-files', '--others', '--exclude-standard'], root).split('\n')
  return [...new Set([...tracked, ...untracked].map((f) => f.trim()).filter(Boolean))].sort()
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
}

function tail(text: string, lines: number): string {
  const all = text.replace(/\r?\n$/, '').split(/\r?\n/)
  return (all.length > lines ? [`... (${all.length - lines} earlier lines left out)`, ...all.slice(-lines)] : all).join('\n')
}

function main(argv: string[]): number {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const args = new Set(argv)
  const baseIndex = argv.indexOf('--base')
  const base = baseIndex >= 0 ? argv[baseIndex + 1] : 'origin/main'
  if (baseIndex >= 0 && (!base || base.startsWith('--'))) throw new Error('--base needs a commit, for example --base origin/main')
  const quick = args.has('--quick')
  const workflow = readFileSync(resolve(root, REFEREE_WORKFLOW), 'utf8')

  const files = args.has('--all') ? ['package.json', `${REFEREE}package.json`] : changedFiles(root, base)
  const plan = makePlan(files, workflow)
  const steps = makeSteps(plan, root, quick)

  const what = args.has('--all') ? 'everything (--all)' : `${files.length} changed file(s) against ${base}`
  console.log(`verify${quick ? ' (quick)' : ''}: ${what}`)
  console.log(`  web app: ${plan.web ? 'yes' : 'no'}   referee app: ${plan.referee ? 'yes' : 'no'}`)
  if (steps.length === 0) console.log('  Nothing to run here.')
  for (const step of steps) console.log(`  - ${step.name}: ${step.command}${step.cwd.endsWith('referee') ? '  (in apps/referee)' : ''}`)

  const missing = [...new Set(steps.map((s) => s.cwd))].filter((cwd) => !existsSync(resolve(cwd, 'node_modules')))
  if (missing.length > 0 && !args.has('--plan')) {
    console.error(`\nNo node_modules in ${missing.join(' and ')}. Run "npm ci" there first.`)
    return 1
  }

  const results: { name: string; ok: boolean; ms: number }[] = []
  if (!args.has('--plan')) {
    // Always the test project, whatever this shell or a .env holds, so nothing it runs can reach a real database
    const env = isolatedEnv(process.env)
    for (const step of steps) {
      console.log(`\n> ${step.name} ...`)
      const started = Date.now()
      const run = spawnSync(step.command, { cwd: step.cwd, env, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      const ms = Date.now() - started
      const ok = run.status === 0
      results.push({ name: step.name, ok, ms })
      console.log(`${ok ? 'ok' : 'FAILED'}  ${step.name}  ${seconds(ms)}`)
      if (!ok) {
        const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
        console.log(tail(output, 150))
        if (/timed out in \d+ms/.test(output)) console.log('\nA test timed out. On a busy computer that is not a regression: run just that file again with "npx vitest run <file>", and look at the load, before changing anything.')
        break
      }
    }
    console.log('\nTimings')
    for (const r of results) console.log(`  ${r.ok ? 'ok    ' : 'FAILED'} ${seconds(r.ms).padStart(7)}  ${r.name}`)
    console.log(`  total  ${seconds(results.reduce((sum, r) => sum + r.ms, 0)).padStart(7)}`)
  }

  const hints: string[] = []
  if (plan.native) hints.push('Native build advisable: files under apps/referee outside src, tests, docs, scripts/*.ts changed (the same rule as referee.yml). GitHub builds Android and iOS when you push; to catch an Android failure first, see "Native builds" in docs/local-development.md. iOS compiles only on GitHub.')
  if (plan.database.length > 0) hints.push(`DB stack test advisable: ${plan.database.slice(0, 5).join(', ')}${plan.database.length > 5 ? ', ...' : ''}. Needs a disposable local Supabase stack (Docker), which this script never starts; see "Database changes" in docs/local-development.md.`)
  if (plan.otherWorkflows.length > 0) hints.push(`Workflow files changed (${plan.otherWorkflows.join(', ')}): only GitHub can run them, so expect the first real check there.`)
  if (files.length > 0 && !plan.web && !plan.referee) hints.push('Only documents or files no check reads. GitHub still runs its web job on every pull request.')
  if (hints.length > 0) console.log(`\n${hints.map((h) => `* ${h}`).join('\n')}`)

  const failed = results.some((r) => !r.ok)
  if (!args.has('--plan')) console.log(failed ? '\nNOT ready to push.' : `\n${quick ? 'Quick checks passed. Run "npm run verify" before pushing.' : 'Ready to push: these are the checks GitHub repeats.'}`)
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
