import { elapsedMs, type Moment } from './captureStats.ts'

/** True at most once per interval. Asked from whatever happens to run, because timers stand still in the background. */
export class Every {
  private readonly intervalMs: number
  private last: Moment | null = null

  constructor(intervalMs: number) {
    this.intervalMs = intervalMs
  }

  due(now: Moment): boolean {
    if (this.last && elapsedMs(this.last, now) < this.intervalMs) return false
    this.last = now
    return true
  }
}

export interface TextFiles {
  /** Null when there is no such file. */
  read: (name: string) => string | null
  write: (name: string, text: string) => void
}

const NAMES = ['report-a.txt', 'report-b.txt'] as const
const END = '== End of the saved report =='

/**
 * The newest report as text on disk, so that a killed app leaves its numbers behind. Two files take turns:
 * an app that is killed while writing one still has the other. Nothing else is ever written.
 */
export class SavedReport {
  private readonly files: TextFiles
  private next: 0 | 1 = 0

  constructor(files: TextFiles) {
    this.files = files
  }

  /** The newest complete report. Later writes do not touch it until the one after. */
  load(): string | null {
    const found = NAMES.map((name, index) => parse(this.files.read(name), index))
      .filter((item) => item !== null)
      .sort((a, b) => b.savedAt - a.savedAt)[0]
    this.next = found?.index === 0 ? 1 : 0
    return found?.text ?? null
  }

  save(savedAtWall: number, text: string): void {
    this.files.write(NAMES[this.next], `${savedAtWall}\n${text}\n${END}`)
    this.next = this.next === 0 ? 1 : 0
  }
}

function parse(content: string | null, index: number): { index: number; savedAt: number; text: string } | null {
  if (!content?.endsWith(`\n${END}`)) return null
  const firstLine = content.indexOf('\n')
  const savedAt = Number(content.slice(0, firstLine))
  return Number.isFinite(savedAt) ? { index, savedAt, text: content.slice(firstLine + 1, -END.length - 1) } : null
}
