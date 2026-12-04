// The mobile app lives in apps/ with its own tooling. The web app's build, lint, tests and CSS must
// never read it, or a broken file over there would stop the website being deployed. These checks
// only make sure the guards stay in place; the tools themselves do the excluding.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (file: string) => readFileSync(resolve(__dirname, '..', file), 'utf8')

// The command-line pattern is the one that counts: a lint config inside apps/ is still loaded by oxlint
// when only .oxlintrc.json ignores the folder, so a broken one there would stop the web build.
it('keeps apps/ out of lint', () => {
  expect(JSON.parse(read('package.json')).scripts.lint).toContain('--ignore-pattern "apps/**"')
  expect(JSON.parse(read('.oxlintrc.json')).ignorePatterns).toContain('apps/**')
})

it('keeps apps/ out of the CSS Tailwind builds', () => {
  expect(read('src/index.css')).toMatch(/^@source not "\.\.\/apps";$/m)
  expect(read('src/index.css')).toMatch(/^@source not "\.\.\/\.github";$/m)
})

it('keeps apps/ out of test discovery without dropping the default excludes', () => {
  const config = read('vite.config.ts')
  expect(config).toContain("exclude: [...configDefaults.exclude, 'apps/**']")
  expect(config).toContain("optimizeDeps: { entries: ['index.html'] }")
  expect(config).toContain("ignored: ['**/apps/**']")
})
