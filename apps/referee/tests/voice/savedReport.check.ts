import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CaptureStats } from '../../src/voice/diagnostics/captureStats.ts'
import { buildReport, wasCutShort } from '../../src/voice/diagnostics/report.ts'
import { Every, SavedReport, type TextFiles } from '../../src/voice/diagnostics/savedReport.ts'

class FakeFiles implements TextFiles {
  readonly content = new Map<string, string>()
  readonly read = (name: string): string | null => this.content.get(name) ?? null
  readonly write = (name: string, text: string): void => {
    this.content.set(name, text)
  }
}

describe('saved report', () => {
  it('gives the next run of the app the newest report, and never uses more than two files', () => {
    const files = new FakeFiles()
    const firstRun = new SavedReport(files)
    assert.equal(firstRun.load(), null)
    for (let i = 1; i <= 5; i += 1) firstRun.save(i * 1_000, `report ${i}\nsecond line`)
    assert.equal(new SavedReport(files).load(), 'report 5\nsecond line')
    assert.equal(files.content.size, 2)
  })

  it('falls back to the other file when the app was killed while writing', () => {
    const files = new FakeFiles()
    const run = new SavedReport(files)
    run.save(1_000, 'complete')
    run.save(2_000, 'the one that was being written')
    const [name, text] = [...files.content].find(([, content]) => content.includes('being written'))!
    for (const cut of ['', text.slice(0, 5), text.slice(0, -3)]) {
      files.write(name, cut)
      assert.equal(new SavedReport(files).load(), 'complete')
    }
  })

  it('does not overwrite the report it just loaded with its first save', () => {
    const files = new FakeFiles()
    const firstRun = new SavedReport(files)
    for (let i = 1; i <= 3; i += 1) firstRun.save(i, `old ${i}`)
    const secondRun = new SavedReport(files)
    assert.equal(secondRun.load(), 'old 3')
    secondRun.save(4, 'new')
    assert.ok([...files.content.values()].some((content) => content.includes('old 3')))
    assert.equal(new SavedReport(files).load(), 'new')
  })

  it('is due at most once per interval, also when only the wall clock moved because the phone slept', () => {
    const every = new Every(30_000)
    assert.equal(every.due({ mono: 0, wall: 0 }), true)
    assert.equal(every.due({ mono: 29_999, wall: 29_999 }), false)
    assert.equal(every.due({ mono: 30_000, wall: 30_000 }), true)
    assert.equal(every.due({ mono: 30_001, wall: 90_000 }), true)
    assert.equal(every.due({ mono: 30_100, wall: 90_100 }), false)
  })

  it('knows a session that never got to Stop', () => {
    const start = { mono: 0, wall: 1_800_000_000_000 }
    const later = { mono: 60_000, wall: start.wall + 60_000 }
    const stats = new CaptureStats(start, 'active')
    const text = () =>
      buildReport({
        appInfo: [],
        processStartedAtWall: 0,
        stats: stats.snapshot(later),
        battery: [],
        log: [],
        logDropped: 0,
        previous: null,
      })
    assert.equal(wasCutShort(text()), true)
    stats.end(later)
    assert.equal(wasCutShort(text()), false)
  })
})
