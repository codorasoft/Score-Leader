/**
 * How well spoken commands were understood, from a table of text: what was said, what it should have become, and what came of it.
 * No audio, no recogniser and no network. What the numbers mean is in docs/voice-experiments.md, part 2.
 */

export type Verdict =
  /** The command, or the question, that was expected. For "nothing": nothing. */
  | 'right'
  /** The right action, and the app has to ask for the player. Safe, and it costs taps. */
  | 'asked'
  /** Something was said and nothing came of it. Annoying, and the referee notices. */
  | 'missed'
  /** Another action, another player, or a command where none was given. The dangerous one. */
  | 'wrong'

export interface Trial {
  /** Every column of the row, by its heading. */
  labels: Record<string, string>
  say: string
  expected: string
  /** What the recogniser wrote. Null when the table has no such column. */
  heard: string | null
  /** The command that came out. Null when the table has no such column. */
  got: string | null
  /** From the end of speech to the command on the screen. */
  ms: number | null
}

/**
 * Words, as the web app compares them (words() in supabase/functions/_shared/voiceNames.ts), and numbers with them: without vowel signs,
 * and with one form for the letters that people and recognisers write differently. Such a difference is not an error of hearing.
 */
export function normalWords(text: string): string[] {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .match(/[\p{L}\p{N}]+/gu) ?? []
}

/** The fewest words to put in, take out or change to get from one to the other. */
export function wordErrors(said: readonly string[], heard: readonly string[]): number {
  let row = heard.map((_, i) => i + 1)
  said.forEach((word, i) => {
    let diagonal = i
    let left = i + 1
    row = row.map((above, j) => {
      const best = Math.min(above + 1, left + 1, diagonal + (word === heard[j] ? 0 : 1))
      diagonal = above
      left = best
      return best
    })
  })
  return row.at(-1) ?? said.length
}

const normal = (command: string) => normalWords(command.replaceAll('_', '')).join(' ')

/** Commands are written as in docs/voice-sentences.tsv: "goal ليث + خالد", "pause", "ask goal", "none". */
export function judge(expected: string, got: string): Verdict {
  const [want, have] = [normal(expected), normal(got)]
  if (want === have) return 'right'
  if (have === 'none') return 'missed'
  return have === `ask ${want.split(' ')[0]}` ? 'asked' : 'wrong'
}

/** A player of the list, from a line "#player name team yes|no". The name is the id too, so commands can be written with names. */
export interface ListedPlayer { id: string; name: string; team: string; playing: boolean }

export function parsePlayers(table: string): ListedPlayer[] {
  return table.split(/\r?\n/).map((line) => line.split('\t')).filter(([mark]) => mark === '#player')
    .map(([, name = '', team = '', playing]) => ({ id: name.trim(), name: name.trim(), team: team.trim(), playing: playing?.trim() === 'yes' }))
}

/** A command as the sentence list writes it: "goal ليث + خالد", "pause", "none". Ids are names there. */
export function commandText(command: { action: string; playerId: string | null; otherId: string | null } | null): string {
  if (!command) return 'none'
  return [command.action, [command.playerId, command.otherId].filter(Boolean).join(' + ')].join(' ').trim()
}

/** One form for a word of a name, with or without «ال»: العجل and عجل are the same name. */
const withoutArticle = (word: string) => (/^ال.{3,}$/u.test(word) ? word.slice(2) : word)

/** The words of the players' names, in that one form. */
const nameParts = (players: readonly ListedPlayer[]) => new Set(players.flatMap(({ name }) => normalWords(name).map(withoutArticle)))

/** The name in a word, also with a short word joined in front of it: لليث، عليث، وخالد, «للعجل». Null for other words. */
function nameIn(word: string, parts: ReadonlySet<string>): string | null {
  for (const prefix of ['', 'ل', 'لل', 'ع', 'ب', 'و', 'ف']) {
    const rest = withoutArticle(word.slice(prefix.length))
    if (word.startsWith(prefix) && rest.length >= 2 && parts.has(rest)) return rest
  }
  return null
}

/**
 * How many of the names that were said the recogniser wrote as the list spells them (after the same normalising as the words).
 * A name said in another script than the list's (أحمد for "Ahmad") is not counted here: the commands show what became of it.
 */
export function namesHeard(trials: readonly Trial[], players: readonly ListedPlayer[]): { said: number; heard: number } | null {
  const parts = nameParts(players)
  let said = 0
  let heard = 0
  for (const trial of trials) {
    if (trial.heard === null) continue
    const left = normalWords(trial.heard).map((word) => nameIn(word, parts)).filter((name) => name !== null)
    for (const name of normalWords(trial.say).map((word) => nameIn(word, parts)).filter((name) => name !== null)) {
      said += 1
      const at = left.indexOf(name)
      if (at >= 0) {
        heard += 1
        left.splice(at, 1)
      }
    }
  }
  return said > 0 ? { said, heard } : null
}

export interface Score {
  trials: number
  /** Errors per word that was said. Null without a column "heard". */
  wordErrorRate: number | null
  /** Names said, and how many of them were written as the list spells them. Null without a column "heard" or a list of players. */
  names: { said: number; heard: number } | null
  /** Null without a column "got". */
  verdicts: Record<Verdict, number> | null
  /** Commands where nothing was said to the app. They are in "wrong" too. */
  falseAlarms: number
  medianMs: number | null
  /** Nine of ten are at most this slow. */
  p90Ms: number | null
}

export function score(trials: readonly Trial[], players: readonly ListedPlayer[] = []): Score {
  let words = 0
  let errors = 0
  let falseAlarms = 0
  let verdicts: Record<Verdict, number> | null = null
  for (const { say, heard, expected, got } of trials) {
    if (heard !== null) {
      const said = normalWords(say)
      words += said.length
      errors += wordErrors(said, normalWords(heard))
    }
    if (got !== null) {
      verdicts ??= { right: 0, asked: 0, missed: 0, wrong: 0 }
      const verdict = judge(expected, got)
      verdicts[verdict] += 1
      if (verdict === 'wrong' && normal(expected) === 'none') falseAlarms += 1
    }
  }
  const times = trials.flatMap(({ ms }) => ms ?? []).sort((a, b) => a - b)
  const atShare = (share: number) => times[Math.max(0, Math.ceil(times.length * share) - 1)] ?? null
  return {
    trials: trials.length,
    wordErrorRate: words > 0 ? errors / words : null,
    names: namesHeard(trials, players),
    verdicts, falseAlarms,
    medianMs: atShare(0.5),
    p90Ms: atShare(0.9),
  }
}

/** What the app makes of a heard sentence, written as the list writes commands ("goal ليث", "none"). */
export type Interpreter = (heard: string) => string

/**
 * "-" in a cell: nothing was heard, or no command came. An empty cell: not tried yet, and the row is left out.
 * With an interpreter the column "got" is not read: the command comes from the column "heard", as the app would make it.
 */
export function parseTrials(table: string, interpret?: Interpreter): { trials: Trial[]; notRun: number } {
  const lines = table.replace(/^﻿/, '').split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('#'))
  const headings = (lines.shift() ?? '').split('\t').map((heading) => heading.trim())
  for (const needed of ['say', 'expected', ...(interpret ? ['heard'] : [])]) {
    if (!headings.includes(needed)) throw new Error(`The table has no column "${needed}". Its columns are: ${headings.join(', ')}`)
  }
  const trials: Trial[] = []
  let notRun = 0
  lines.forEach((line, index) => {
    const cells = line.split('\t').map((cell) => cell.trim())
    if (cells.length > headings.length) throw new Error(`Row ${index + 1} has more cells than the table has columns: ${line}`)
    const labels = Object.fromEntries(headings.map((heading, i) => [heading, cells[i] ?? '']))
    const { say = '', expected = '', heard, ms } = labels
    const got = interpret && heard ? interpret(heard === '-' ? '' : heard) : labels.got
    if (!say || !expected) throw new Error(`Row ${index + 1} needs "say" and "expected": ${line}`)
    if (heard === '' || got === '' || (heard === undefined && got === undefined)) {
      notRun += 1
      return
    }
    if (ms && !(Number(ms) >= 0)) throw new Error(`Row ${index + 1}: "${ms}" is not a number of milliseconds`)
    trials.push({
      labels, say, expected,
      heard: heard === undefined ? null : heard === '-' ? '' : heard,
      got: got === undefined ? null : got === '-' ? 'none' : got,
      ms: ms ? Number(ms) : null,
    })
  })
  return { trials, notRun }
}

const percent = (part: number, whole: number) => `${((part / whole) * 100).toFixed(1)}%`

export function describeScore(name: string, { trials, wordErrorRate, names, verdicts, falseAlarms, medianMs, p90Ms }: Score): string {
  const of = (count: number) => `${count} of ${trials} (${percent(count, trials)})`
  return [
    `${name}: ${trials} sentences`,
    ...(verdicts ? [
      `  WRONG   ${of(verdicts.wrong)}, ${falseAlarms} of them where no command was given`,
      `  right   ${of(verdicts.right)}`,
      `  asked   ${of(verdicts.asked)}`,
      `  missed  ${of(verdicts.missed)}`,
    ] : []),
    ...(wordErrorRate === null ? [] : [`  word error rate ${(wordErrorRate * 100).toFixed(1)}%`]),
    ...(names === null ? [] : [`  names written as in the list: ${names.heard} of ${names.said} (${percent(names.heard, names.said)})`]),
    ...(medianMs === null ? [] : [`  time to the result: half within ${medianMs} ms, nine of ten within ${p90Ms} ms`]),
  ].join('\n')
}

export function scoreReport(table: string, by: readonly string[], interpret?: Interpreter): string {
  const { trials, notRun } = parseTrials(table, interpret)
  if (trials.length === 0) return `No sentence in this table has been tried yet (${notRun} rows).`
  const players = parsePlayers(table)
  const parts = [describeScore('All', score(trials, players))]
  if (notRun > 0) parts.push(`${notRun} rows were not tried and are not counted.`)
  for (const column of by) {
    const values = [...new Set(trials.map(({ labels }) => labels[column]))]
    if (values.includes(undefined)) throw new Error(`The table has no column "${column}".`)
    for (const value of values) parts.push(describeScore(`${column} = ${value}`, score(trials.filter(({ labels }) => labels[column] === value), players)))
  }
  const wrong = trials.filter(({ expected, got }) => got !== null && judge(expected, got) === 'wrong')
  if (wrong.length > 0) {
    parts.push(['Every wrong one:', ...wrong.map(({ say, expected, heard, got }) =>
      `  said "${say}"${heard === null ? '' : `, heard "${heard}"`}, expected "${expected}", got "${got}"`)].join('\n'))
  }
  return parts.join('\n\n')
}
