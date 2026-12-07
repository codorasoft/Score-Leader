// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The shared rules must run unchanged in the browser, in React Native and in Node. tsconfig.json (no DOM, no type
// packages) keeps browser and Node globals out; this keeps every other package out: a core file may only import
// another core file, by its full name.
const here = fileURLToPath(new URL('.', import.meta.url))
const sources = readdirSync(here).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))

const specifiers = (text: string): string[] =>
  [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)].map((m) => m[1])

describe('packages/core', () => {
  it('has the match rules', () => {
    expect(sources).toEqual(expect.arrayContaining([
      'matchClock.ts', 'matchEdit.ts', 'matchFormat.ts', 'matchOutcome.ts', 'matchRotation.ts', 'matchScreen.ts',
      'ops.ts', 'pitchOps.ts', 'shuffle.ts', 'teamColors.ts', 'types.ts',
    ]))
  })

  it.each(sources)('%s imports nothing but core files', (name) => {
    for (const specifier of specifiers(readFileSync(here + name, 'utf8'))) {
      expect(specifier, `${name} imports ${specifier}`).toMatch(/^\.\/[\w-]+\.ts$/)
      expect(sources, `${name} imports ${specifier}, which is not in core`).toContain(specifier.slice(2))
    }
  })

  it('finds imports of every form', () => {
    expect(specifiers(`import type { A } from './a.ts'\nimport { B } from "react"\nexport * from './c.ts'\nimport 'x'\nconst d = await import('./d.ts')`))
      .toEqual(['./a.ts', 'react', './c.ts', 'x', './d.ts'])
  })
})
