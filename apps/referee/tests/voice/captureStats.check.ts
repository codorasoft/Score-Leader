import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { CaptureStats, type Moment } from '../../src/voice/diagnostics/captureStats.ts'
import { measureLevel } from '../../src/voice/diagnostics/level.ts'
import { describeGap, describeSegment } from '../../src/voice/diagnostics/report.ts'

const RATE = 16_000
const FRAMES = 1_600
const SPEECH = { rms: 0.05, peak: 0.3 }
const ZEROS = { rms: 0, peak: 0 }

/** A phone whose two clocks move together, unless the CPU "sleeps". */
class Phone {
  now: Moment = { mono: 1_000, wall: 1_800_000_000_000 }
  readonly stats = new CaptureStats(this.now, 'active')

  wait(ms: number): void {
    this.now = { mono: this.now.mono + ms, wall: this.now.wall + ms }
  }

  sleep(ms: number): void {
    this.now = { mono: this.now.mono, wall: this.now.wall + ms }
  }

  callback(level = SPEECH): void {
    this.stats.recordAudio(this.now, FRAMES, RATE, level)
  }

  /** Normal running: a callback every 100 ms and a timer every second. */
  run(ms: number, { level = SPEECH, timers = true } = {}): void {
    for (let passed = 100; passed <= ms; passed += 100) {
      this.wait(100)
      this.callback(level)
      if (timers && passed % 1_000 === 0) this.stats.recordHeartbeat(this.now)
    }
  }

  snapshot() {
    return this.stats.snapshot(this.now)
  }
}

describe('level', () => {
  it('measures rms and peak', () => {
    const level = measureLevel(Float32Array.from([0.5, -0.5, 0.5, -0.5]))
    assert.equal(level.rms, 0.5)
    assert.equal(level.peak, 0.5)
    assert.deepEqual(measureLevel(new Float32Array(0)), ZEROS)
  })
})

describe('capture stats', () => {
  it('adds up a healthy session', () => {
    const phone = new Phone()
    phone.run(60_000)
    const result = phone.snapshot()
    assert.equal(result.callbacks, 600)
    assert.ok(Math.abs(result.audioSeconds - 60) < 0.001)
    assert.equal(result.wallSeconds, 60)
    assert.equal(result.maxGapMs, 100)
    assert.equal(result.gapsOverThreshold, 0)
    assert.equal(result.gapHistogram[0], 599)
    assert.equal(result.heartbeats, 60)
    assert.equal(result.firstCallbackAfterMs, 100)
    assert.equal(result.lastCallbackAgeMs, 0)
    assert.equal(result.health, 'live')
    assert.equal(result.recentCallbacks.length, 50)
  })

  it('tells a silent microphone from no callbacks', () => {
    const silent = new Phone()
    silent.run(5_000, { level: ZEROS })
    assert.equal(silent.snapshot().health, 'silent')
    assert.equal(silent.snapshot().silentCallbacks, 50)
    assert.equal(silent.snapshot().longestSilenceMs, 4_900)
    silent.run(1_000)
    assert.equal(silent.snapshot().health, 'live')
    assert.equal(silent.snapshot().currentSilenceMs, 0)
    assert.equal(silent.snapshot().longestSilenceMs, 4_900)

    const stalled = new Phone()
    stalled.run(5_000)
    stalled.wait(5_000)
    assert.equal(stalled.snapshot().health, 'stalled')
    assert.equal(stalled.snapshot().silentCallbacks, 0)
    assert.equal(stalled.snapshot().lastCallbackAgeMs, 5_000)
  })

  it('waits for the first callback, then calls it stalled', () => {
    const phone = new Phone()
    phone.wait(500)
    assert.equal(phone.snapshot().health, 'waiting')
    assert.equal(phone.snapshot().firstCallbackAfterMs, null)
    phone.wait(5_000)
    assert.equal(phone.snapshot().health, 'stalled')
  })

  it('sees that audio held up in JS arrived late but complete', () => {
    const phone = new Phone()
    phone.run(2_000)
    phone.wait(30_000)
    // The native side kept capturing: everything from the gap is delivered at once.
    for (let i = 0; i < 300; i += 1) phone.callback()
    phone.run(6_000)
    const [gap] = phone.snapshot().gaps
    assert.ok(gap)
    assert.equal(gap.gapMs, 30_000)
    assert.ok(gap.lostSeconds !== null && gap.lostSeconds < 0.2)
    assert.match(describeGap(gap), /late but is complete/)
  })

  it('sees that audio from a gap is lost', () => {
    const phone = new Phone()
    phone.run(2_000)
    phone.wait(30_000)
    phone.run(1_000)
    const undecided = phone.snapshot().gaps[0]
    assert.ok(undecided)
    assert.equal(undecided.lostSeconds, null)
    assert.match(describeGap(undecided), /too recent/)
    phone.run(6_000)
    const [gap] = phone.snapshot().gaps
    assert.ok(gap?.lostSeconds)
    assert.ok(Math.abs(gap.lostSeconds - 30) < 0.2)
    assert.match(describeGap(gap), /audio is missing/)
    assert.equal(phone.snapshot().gapsOverThreshold, 1)
  })

  it('takes back "missing" when a busy phone hands over the audio only after a while', () => {
    const phone = new Phone()
    phone.run(2_000)
    // Ten short gaps in a row, all audio of which arrives 20 seconds later.
    for (let i = 0; i < 10; i += 1) {
      phone.wait(900)
      phone.callback()
    }
    phone.run(6_000)
    const early = phone.snapshot().gaps[0]
    assert.ok(early?.lostSeconds)
    assert.ok(early.lostSeconds <= early.gapMs / 1_000, 'a gap cannot lose more audio than it is long')
    phone.run(14_000)
    for (let i = 0; i < 80; i += 1) phone.callback()
    phone.run(1_000)
    for (const gap of phone.snapshot().gaps) {
      assert.ok(gap.lostSeconds !== null && gap.lostSeconds < 0.1)
      assert.match(describeGap(gap), /late but is complete/)
    }
  })

  it('finds a gap in which the CPU slept and the monotonic clock stood still', () => {
    const phone = new Phone()
    phone.run(2_000)
    phone.sleep(60_000)
    phone.run(6_000)
    const result = phone.snapshot()
    assert.equal(result.maxGapMs, 60_100)
    assert.equal(result.gaps[0]?.monoGapMs, 100)
    assert.ok(result.wallSeconds - result.monoSeconds === 60)
    assert.match(describeGap(result.gaps[0]!), /CPU slept about 60\.0 s/)
  })

  it('is not fooled by the wall clock being set back', () => {
    const phone = new Phone()
    phone.run(1_000)
    phone.now = { mono: phone.now.mono, wall: phone.now.wall - 3_600_000 }
    phone.run(1_000)
    assert.equal(phone.snapshot().maxGapMs, 100)
    assert.equal(phone.snapshot().health, 'live')
  })

  it('keeps the time behind the lock screen apart', () => {
    const phone = new Phone()
    phone.run(3_000)
    phone.stats.recordAppState(phone.now, 'background')
    phone.run(10_000, { timers: false })
    phone.stats.recordAppState(phone.now, 'active')
    phone.run(2_000)
    const segments = phone.snapshot().segments
    assert.deepEqual(
      segments.map(({ state, callbacks, heartbeats, durationMs }) => [state, callbacks, heartbeats, durationMs]),
      [
        ['active', 30, 3, 3_000],
        ['background', 100, 0, 10_000],
        ['active', 20, 2, 2_000],
      ],
    )
    assert.match(describeSegment(segments[1]!), /audio for 100% of the time; longest quiet 0\.1 s.*timer ran 0 of about 10/)
  })

  it('says so when nothing at all arrived in the background', () => {
    const phone = new Phone()
    phone.run(3_000)
    phone.stats.recordAppState(phone.now, 'background')
    phone.wait(20_000)
    phone.stats.recordAppState(phone.now, 'active')
    const background = phone.snapshot().segments[1]
    assert.ok(background)
    assert.equal(background.maxQuietMs, 20_000)
    assert.match(describeSegment(background), /NO audio callbacks/)
  })

  it('gives no percentage for a moment in the background', () => {
    const phone = new Phone()
    phone.run(3_000)
    phone.stats.recordAppState(phone.now, 'background')
    phone.wait(20)
    phone.callback()
    phone.stats.recordAppState(phone.now, 'active')
    assert.equal(describeSegment(phone.snapshot().segments[1]!), 'too short to tell')
  })

  it('does not count a pause from the notification as a failure', () => {
    const phone = new Phone()
    phone.run(2_000)
    phone.stats.recordPaused(phone.now, true)
    phone.wait(20_000)
    assert.equal(phone.snapshot().health, 'paused')
    assert.equal(phone.snapshot().segments[0]?.maxQuietMs, 100)
    phone.stats.recordPaused(phone.now, false)
    phone.run(6_000)
    const result = phone.snapshot()
    assert.equal(result.pausedSeconds, 20)
    assert.equal(result.maxGapMs, 100)
    assert.equal(result.gapsOverThreshold, 0)
    assert.equal(result.gaps[0]?.paused, true)
    assert.equal(result.segments[0]?.maxQuietMs, 100)
    assert.match(describeSegment(result.segments[0]!), /audio for 100%/)
  })

  it('freezes at the end and ignores audio that trickles in', () => {
    const phone = new Phone()
    phone.run(2_000)
    phone.stats.end(phone.now)
    phone.wait(60_000)
    phone.callback()
    phone.stats.recordHeartbeat(phone.now)
    phone.stats.recordAppState(phone.now, 'background')
    phone.stats.end(phone.now)
    const result = phone.snapshot()
    assert.equal(result.ended, true)
    assert.equal(result.callbacks, 20)
    assert.equal(result.wallSeconds, 2)
    assert.equal(result.segments.length, 1)
  })

  it('stays bounded over a very long, very bad session', () => {
    const phone = new Phone()
    for (let hour = 0; hour < 6; hour += 1) {
      for (let i = 0; i < 1_200; i += 1) {
        phone.wait(3_000)
        phone.callback()
        phone.stats.recordAppState(phone.now, i % 2 === 0 ? 'background' : 'active')
      }
    }
    const result = phone.snapshot()
    assert.equal(result.gaps.length, 60)
    assert.ok(result.gapsDropped > 7_000)
    assert.equal(result.segments.length, 81)
    assert.equal(result.minutes.length, 240)
    assert.ok(result.minutesDropped > 0)
  })
})
