/**
 * Scores a table of recognition tests. Run it from apps/referee:
 *
 *   npm run score:voice -- results.tsv [--by dialect,noise]
 *
 * The table is text with tabs between the columns, as a spreadsheet exports it: docs/voice-sentences.tsv with the columns
 * "heard", "got" and "ms" added, and any others to compare by.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { scoreReport } from './voiceScore.ts'

const { values, positionals: [file] } = parseArgs({ allowPositionals: true, options: { by: { type: 'string', default: '' } } })
if (!file) {
  console.error('Which file? npm run score:voice -- results.tsv [--by dialect,noise]')
  process.exit(1)
}
console.log(scoreReport(readFileSync(file, 'utf8'), values.by.split(',').map((column) => column.trim()).filter(Boolean)))
