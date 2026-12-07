import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { globToRegExp, makePlan, makeSteps, parseNativeExclusions, parseWorkflowPaths } from './verify.ts'

// The real workflow: if its shape changes so that verify.ts cannot read it, this fails instead of the script quietly checking less
const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/referee.yml'), 'utf8')

describe('the referee workflow, read by verify.ts', () => {
  it('lists the paths that start it', () => {
    const paths = parseWorkflowPaths(workflow)
    expect(paths).toContain('apps/referee/**')
    expect(paths).toContain('src/locales/*.json')
    expect(paths).toContain('supabase/functions/_shared/voiceCommand.ts')
  })

  it('lists what cannot break a native build', () => {
    expect(parseNativeExclusions(workflow)).toEqual(['src', 'tests', 'docs', '*.md', 'index.ts', 'scripts/*.ts', '.oxlintrc.json'])
  })

  it('refuses a workflow it cannot read', () => {
    expect(() => parseWorkflowPaths('on:\n  pull_request:\n')).toThrow(/paths: &paths/)
    expect(() => parseNativeExclusions('run: echo')).toThrow(/native-build/)
  })
})

describe('globToRegExp', () => {
  it('keeps * inside a folder and lets ** cross folders', () => {
    expect(globToRegExp('src/locales/*.json').test('src/locales/en.json')).toBe(true)
    expect(globToRegExp('src/locales/*.json').test('src/locales/x/en.json')).toBe(false)
    expect(globToRegExp('apps/referee/**').test('apps/referee/src/a/b.ts')).toBe(true)
    expect(globToRegExp('src/utils/pitchOps.ts').test('src/utils/pitchOpsXts')).toBe(false)
  })
})

describe('makePlan', () => {
  const plan = (...files: string[]) => makePlan(files, workflow)

  it('has nothing to do for no change', () => {
    expect(plan()).toMatchObject({ web: false, referee: false, native: false, database: [] })
  })

  it('checks only the website for a website change', () => {
    expect(plan('src/pages/Home.tsx')).toMatchObject({ web: true, referee: false, native: false })
  })

  it('checks the referee app too when the website file is one its tests load', () => {
    expect(plan('src/utils/matchClock.ts')).toMatchObject({ web: true, referee: true, native: false })
    expect(plan('src/locales/ar.json')).toMatchObject({ web: true, referee: true, native: false })
  })

  it('checks only the referee app for a change in it, and no native build for its code, tests and documents', () => {
    expect(plan('apps/referee/src/a.ts', 'apps/referee/tests/a.check.ts', 'apps/referee/docs/x.txt', 'apps/referee/README.md', 'apps/referee/scripts/x.ts')).toMatchObject({ web: false, referee: true, native: false })
  })

  it('asks for a native build for anything else in the referee folder, and for its workflow', () => {
    for (const file of ['apps/referee/app.json', 'apps/referee/package-lock.json', 'apps/referee/plugins/x.js', 'apps/referee/scripts/check-apk.sh', '.github/workflows/referee.yml']) {
      expect(plan(file).native, file).toBe(true)
    }
  })

  it('does not run anything for documents', () => {
    expect(plan('docs/a.md', 'README.md')).toMatchObject({ web: false, referee: false })
  })

  it('points at the database stack for migrations, tests and the real-server scripts', () => {
    expect(plan('supabase/migrations/20261201000001_x.sql', 'scripts/outboxRealServer.mjs').database).toHaveLength(2)
    expect(plan('src/a.ts').database).toEqual([])
  })

  it('notes workflow files other than the referee one', () => {
    expect(plan('.github/workflows/ci.yml').otherWorkflows).toEqual(['.github/workflows/ci.yml'])
  })
})

describe('makeSteps', () => {
  const root = '/repo'
  const all = () => true

  it('runs the same four web steps as ci.yml in the full run', () => {
    const steps = makeSteps(makePlan(['src/a.ts'], workflow), root, false, all)
    expect(steps.map((s) => s.command)).toEqual(['npm run typecheck', 'npm run lint', 'npm test', 'npx vite build'])
  })

  it('runs the referee check and export for the referee app', () => {
    const steps = makeSteps(makePlan(['apps/referee/src/a.ts'], workflow), root, false, all)
    expect(steps.map((s) => s.command)).toEqual(['npm run check', 'npx expo export --platform android --platform ios'])
    expect(steps[0].cwd).toMatch(/apps[\\/]referee$/)
  })

  it('narrows the quick run to the changed files', () => {
    const steps = makeSteps(makePlan(['src/a.ts', 'src/a.test.ts', 'src/b.json'], workflow), root, true, all)
    expect(steps.map((s) => s.command)).toEqual([
      'npm run typecheck',
      'npx oxlint --deny-warnings "src/a.ts" "src/a.test.ts"',
      'npx vitest related --run "src/a.ts" "src/a.test.ts"',
    ])
  })

  it('leaves out files that were deleted, and skips a step with nothing left', () => {
    const steps = makeSteps(makePlan(['src/gone.ts'], workflow), root, true, () => false)
    expect(steps.map((s) => s.command)).toEqual(['npm run typecheck'])
  })

  it('has no steps for documents', () => {
    expect(makeSteps(makePlan(['docs/a.md'], workflow), root, false, all)).toEqual([])
  })
})
