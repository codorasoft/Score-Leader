import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CaptureStats } from '../../src/voice/diagnostics/captureStats.ts'
import { buildReport } from '../../src/voice/diagnostics/report.ts'
import type { BatteryReading } from '../../src/voice/diagnostics/battery.ts'

describe('report', () => {
  it('works before any session', () => {
    const empty = { appInfo: ['release build'], processStartedAtWall: 0, stats: null, battery: [], log: [], logDropped: 0 }
    const text = buildReport({ ...empty, previous: null })
    assert.match(text, /No session since the app started/)
    assert.doesNotMatch(text, /earlier run/)
    assert.match(buildReport({ ...empty, previous: 'what was saved' }), /Saved by an earlier run of the app ####\nwhat was saved$/)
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
    const battery: BatteryReading[] = [
      { wall: now.wall, level: 0.834, state: 'on battery', saver: false, optimised: true },
      { wall: now.wall, level: null, state: 'state unknown', saver: true, optimised: null },
    ]
    const text = buildReport({
      appInfo: ['release build'],
      processStartedAtWall: now.wall,
      stats: stats.snapshot(now),
      battery,
      log,
      logDropped: 3,
      previous: null,
    })
    assert.match(text, /Audio received 7200\.0 s = 100\.0% of the time/)
    assert.match(text, /Callbacks 72000; first after 100 ms/)
    assert.match(text, /Zero-only callbacks 72;/)
    assert.match(text, /<150: 71999, /)
    assert.match(text, /3 older ones dropped/)
    assert.match(text, / 83%; on battery; battery saver off; app is battery optimised/)
    assert.match(text, / level unknown; state unknown; battery saver ON\n/)
    assert.ok(text.length < 60_000, `the report has ${text.length} characters`)
  })
})
