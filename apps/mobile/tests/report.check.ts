import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CaptureStats } from '../src/diagnostics/captureStats.ts'
import { buildReport } from '../src/diagnostics/report.ts'

describe('report', () => {
  it('works before any session', () => {
    const text = buildReport({ appInfo: ['release build'], processStartedAtWall: 0, stats: null, log: [], logDropped: 0 })
    assert.match(text, /No session since the app started/)
  })

  it('holds the numbers of a session, stays small enough to share, and has no samples in it', () => {
    let now = { mono: 0, wall: 1_800_000_000_000 }
    const stats = new CaptureStats(now, 'active')
    for (let i = 0; i < 120 * 60 * 10; i += 1) {
      now = { mono: now.mono + 100, wall: now.wall + 100 }
      stats.recordAudio(now, 1_600, 16_000, { rms: 0.1, peak: i % 1_000 === 0 ? 0 : 0.5 })
    }
    stats.end(now)
    const log = Array.from({ length: 400 }, (_, i) => ({ wall: now.wall, text: `Audio route changed: line ${i}` }))
    const text = buildReport({
      appInfo: ['release build'],
      processStartedAtWall: now.wall,
      stats: stats.snapshot(now),
      log,
      logDropped: 3,
    })
    assert.match(text, /Audio received 7200\.0 s = 100\.0% of the time/)
    assert.match(text, /Callbacks 72000; first after 100 ms/)
    assert.match(text, /Zero-only callbacks 72;/)
    assert.match(text, /<150: 71999, /)
    assert.match(text, /3 older ones dropped/)
    assert.ok(text.length < 60_000, `the report has ${text.length} characters`)
  })
})
