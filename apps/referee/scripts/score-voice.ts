/**
 * Scores a table of recognition tests. Run it from apps/referee:
 *
 *   npm run score:voice -- results.tsv [--by dialect,noise] [--rules]
 *
 * The table is text with tabs between the columns, as a spreadsheet exports it: docs/voice-sentences.tsv with the columns
 * "heard", "got" and "ms" added, and any others to compare by.
 *
 * --rules: the command of each row is what the web app's rules on the phone (understandLocally) make of the column "heard", and a
 * column "got" is not needed. What they leave open counts as missed: on the phone it becomes a question, never a guess.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { commandText, parsePlayers, scoreReport, type Interpreter, type ListedPlayer } from './voiceScore.ts'

interface LocalCommand { action: string; playerId: string | null; otherId: string | null }
type UnderstandLocally = (text: string, players: ListedPlayer[]) => LocalCommand | null

const { values, positionals: [file] } = parseArgs({
  allowPositionals: true,
  options: { by: { type: 'string', default: '' }, rules: { type: 'boolean', default: false } },
})
if (!file) {
  console.error('Which file? npm run score:voice -- results.tsv [--by dialect,noise] [--rules]')
  process.exit(1)
}
const table = readFileSync(file, 'utf8')
let interpret: Interpreter | undefined
if (values.rules) {
  // The web app's own file, loaded as it is and not type-checked with this project's settings
  const web = new URL('../../../supabase/functions/_shared/voiceLocal.ts', import.meta.url).href
  const { understandLocally } = await import(web) as { understandLocally: UnderstandLocally }
  const players = parsePlayers(table)
  interpret = (heard) => commandText(understandLocally(heard, players))
}
console.log(scoreReport(table, values.by.split(',').map((column) => column.trim()).filter(Boolean), interpret))
