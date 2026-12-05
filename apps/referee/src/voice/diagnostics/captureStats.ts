import { DIGITAL_SILENCE_PEAK, type Level } from './level.ts'
import { Ring } from './ring.ts'

/**
 * Two clocks for one moment. `mono` is performance.now(): it never jumps, but on Android it is
 * CLOCK_MONOTONIC, which stands still while the CPU sleeps. `wall` is Date.now(): it keeps going
 * through sleep, but the system may correct it. Both are needed to see a suspended phone.
 */
export interface Moment {
  mono: number
  wall: number
}

/** Time between two moments: the longer answer, so neither sleep nor a clock correction hides a gap. */
export function elapsedMs(from: Moment, to: Moment): number {
  return Math.max(0, to.mono - from.mono, to.wall - from.wall)
}

/** A gap between callbacks that is longer than this is reported (callbacks are asked for every 100 ms). */
export const GAP_THRESHOLD_MS = 500
/** How long after a gap to look at the audio total before saying whether the audio was lost or only late. */
const GAP_SETTLE_MS = 5_000
/** A busy phone can need longer to hand over what piled up, so the answer may still change from lost to late until then. */
const GAP_WATCH_MS = 60_000
const STALLED_AFTER_MS = 1_500
const SILENT_AFTER_MS = 2_000

export const GAP_BUCKETS_MS = [150, 250, 500, 1_000, 2_000, 5_000, 30_000] as const

export interface CallbackRecord extends Moment, Level {
  frames: number
}

export interface Gap {
  endedAtWall: number
  gapMs: number
  /** The same gap on the clock that stops while the CPU sleeps. Much smaller than gapMs = the phone slept. */
  monoGapMs: number
  /** The session was paused from the notification during this gap, so it is expected. */
  paused: boolean
  /** Audio missing from the total once things settled. Null until then. Near 0: delivered late. Near the gap: lost. */
  lostSeconds: number | null
}

/** What happened while the app was in one AppState. */
export interface Segment {
  state: string
  startedAtWall: number
  durationMs: number
  callbacks: number
  silentCallbacks: number
  audioSeconds: number
  heartbeats: number
  /** Longest time without a callback inside this segment, including its start and end, but not a pause from the notification. */
  maxQuietMs: number
  pausedMs: number
}

export interface MinuteRow {
  minute: number
  callbacks: number
  silentCallbacks: number
  audioSeconds: number
  heartbeats: number
  maxGapMs: number
  peak: number
}

export type Health = 'waiting' | 'live' | 'silent' | 'stalled' | 'paused'

export interface StatsSnapshot {
  startedAt: Moment
  takenAt: Moment
  ended: boolean
  health: Health
  wallSeconds: number
  monoSeconds: number
  pausedSeconds: number
  callbacks: number
  silentCallbacks: number
  audioSeconds: number
  firstCallbackAfterMs: number | null
  lastCallbackAgeMs: number | null
  lastLevel: Level | null
  currentSilenceMs: number
  longestSilenceMs: number
  maxGapMs: number
  gapsOverThreshold: number
  /** One more entry than GAP_BUCKETS_MS: the last one counts everything longer. */
  gapHistogram: number[]
  gaps: Gap[]
  gapsDropped: number
  heartbeats: number
  maxHeartbeatGapMs: number
  segments: Segment[]
  segmentsDropped: number
  minutes: MinuteRow[]
  minutesDropped: number
  recentCallbacks: CallbackRecord[]
}

interface OpenSegment extends Segment {
  startedAt: Moment
  quietSince: Moment
}

interface PendingGap {
  gap: Gap
  closedAt: Moment
  deficitBefore: number
}

/** Everything the screen and the report know about one session. Bounded: a whole match fits in memory. */
export class CaptureStats {
  private readonly startedAt: Moment
  private endedAt: Moment | null = null
  private firstCallback: Moment | null = null
  private lastCallback: Moment | null = null
  private lastHeartbeat: Moment | null = null
  private pausedSince: Moment | null = null
  private pausedDuringGap = false
  private pausedMs = 0
  private callbacks = 0
  private silentCallbacks = 0
  private audioSeconds = 0
  private lastLevel: Level | null = null
  private silentSince: Moment | null = null
  private longestSilenceMs = 0
  private maxGapMs = 0
  private gapsOverThreshold = 0
  private readonly gapHistogram = [...GAP_BUCKETS_MS, 0].map(() => 0)
  private readonly gaps = new Ring<Gap>(60)
  private pendingGaps: PendingGap[] = []
  private heartbeats = 0
  private maxHeartbeatGapMs = 0
  private readonly segments = new Ring<Segment>(80)
  private segment: OpenSegment
  private readonly minutes = new Ring<MinuteRow>(240)
  private readonly recentCallbacks = new Ring<CallbackRecord>(50)

  constructor(now: Moment, appState: string) {
    this.startedAt = now
    this.segment = openSegment(appState, now)
  }

  recordAudio(now: Moment, frames: number, sampleRate: number, level: Level): void {
    if (this.endedAt) return
    const seconds = sampleRate > 0 ? frames / sampleRate : 0
    const previous = this.lastCallback
    const deficitBefore = previous ? this.deficitSeconds(previous) : 0

    this.callbacks += 1
    this.audioSeconds += seconds
    this.segment.callbacks += 1
    this.segment.audioSeconds += seconds
    const minute = this.minuteAt(now)
    minute.callbacks += 1
    minute.audioSeconds += seconds
    minute.peak = Math.max(minute.peak, level.peak)

    if (previous) this.recordGap(previous, now, deficitBefore, minute)
    else this.firstCallback = now
    this.settleGaps(now)

    if (!this.pausedDuringGap) {
      this.segment.maxQuietMs = Math.max(this.segment.maxQuietMs, elapsedMs(this.segment.quietSince, now))
    }
    this.segment.quietSince = now

    if (level.peak < DIGITAL_SILENCE_PEAK) {
      this.silentCallbacks += 1
      this.segment.silentCallbacks += 1
      minute.silentCallbacks += 1
      this.silentSince ??= now
      this.longestSilenceMs = Math.max(this.longestSilenceMs, elapsedMs(this.silentSince, now))
    } else {
      this.silentSince = null
    }

    this.lastLevel = level
    this.lastCallback = now
    this.pausedDuringGap = this.pausedSince !== null
    this.recentCallbacks.push({ ...now, frames, ...level })
  }

  recordHeartbeat(now: Moment): void {
    if (this.endedAt) return
    this.heartbeats += 1
    this.segment.heartbeats += 1
    this.minuteAt(now).heartbeats += 1
    this.maxHeartbeatGapMs = Math.max(this.maxHeartbeatGapMs, elapsedMs(this.lastHeartbeat ?? this.startedAt, now))
    this.lastHeartbeat = now
  }

  recordAppState(now: Moment, state: string): void {
    if (this.endedAt || state === this.segment.state) return
    this.segments.push(this.closeSegment(now))
    this.segment = openSegment(state, now)
  }

  recordPaused(now: Moment, paused: boolean): void {
    if (this.endedAt || paused === (this.pausedSince !== null)) return
    if (paused) {
      this.pausedSince = now
      this.pausedDuringGap = true
    } else if (this.pausedSince) {
      this.pausedMs += elapsedMs(this.pausedSince, now)
      this.segment.pausedMs += elapsedMs(later(this.pausedSince, this.segment.startedAt), now)
      this.pausedSince = null
    }
  }

  /** Freezes the numbers. Audio that trickles in afterwards is ignored. */
  end(now: Moment): void {
    if (this.endedAt) return
    this.recordPaused(now, false)
    this.maxHeartbeatGapMs = Math.max(this.maxHeartbeatGapMs, elapsedMs(this.lastHeartbeat ?? this.startedAt, now))
    this.segments.push(this.closeSegment(now))
    this.endedAt = now
  }

  snapshot(at: Moment): StatsSnapshot {
    const now = this.endedAt ?? at
    const open = this.endedAt ? [] : [this.closeSegment(now)]
    return {
      startedAt: this.startedAt,
      takenAt: now,
      ended: this.endedAt !== null,
      health: this.healthAt(now),
      wallSeconds: (now.wall - this.startedAt.wall) / 1_000,
      monoSeconds: (now.mono - this.startedAt.mono) / 1_000,
      pausedSeconds: this.pausedMsAt(now) / 1_000,
      callbacks: this.callbacks,
      silentCallbacks: this.silentCallbacks,
      audioSeconds: this.audioSeconds,
      firstCallbackAfterMs: this.firstCallback ? elapsedMs(this.startedAt, this.firstCallback) : null,
      lastCallbackAgeMs: this.lastCallback ? elapsedMs(this.lastCallback, now) : null,
      lastLevel: this.lastLevel,
      currentSilenceMs: this.silentSince ? elapsedMs(this.silentSince, now) : 0,
      longestSilenceMs: this.longestSilenceMs,
      maxGapMs: this.maxGapMs,
      gapsOverThreshold: this.gapsOverThreshold,
      gapHistogram: [...this.gapHistogram],
      gaps: this.gaps.toArray().map((gap) => ({ ...gap })),
      gapsDropped: this.gaps.dropped,
      heartbeats: this.heartbeats,
      maxHeartbeatGapMs: this.maxHeartbeatGapMs,
      segments: [...this.segments.toArray(), ...open],
      segmentsDropped: this.segments.dropped,
      minutes: this.minutes.toArray().map((row) => ({ ...row })),
      minutesDropped: this.minutes.dropped,
      recentCallbacks: this.recentCallbacks.toArray(),
    }
  }

  /** Cheap, for the screen. Everything else is in snapshot(). */
  healthAt(now: Moment): Health {
    if (this.pausedSince) return 'paused'
    const quietMs = elapsedMs(this.lastCallback ?? this.startedAt, now)
    if (quietMs > STALLED_AFTER_MS) return 'stalled'
    if (!this.lastCallback) return 'waiting'
    if (this.silentSince && elapsedMs(this.silentSince, now) > SILENT_AFTER_MS) return 'silent'
    return 'live'
  }

  private recordGap(previous: Moment, now: Moment, deficitBefore: number, minute: MinuteRow): void {
    const gapMs = elapsedMs(previous, now)
    const bucket = GAP_BUCKETS_MS.findIndex((limit) => gapMs < limit)
    const index = bucket === -1 ? GAP_BUCKETS_MS.length : bucket
    this.gapHistogram[index] = (this.gapHistogram[index] ?? 0) + 1
    if (!this.pausedDuringGap) {
      this.maxGapMs = Math.max(this.maxGapMs, gapMs)
      minute.maxGapMs = Math.max(minute.maxGapMs, gapMs)
    }
    if (gapMs <= GAP_THRESHOLD_MS) return
    if (!this.pausedDuringGap) this.gapsOverThreshold += 1
    const gap: Gap = {
      endedAtWall: now.wall,
      gapMs,
      monoGapMs: now.mono - previous.mono,
      paused: this.pausedDuringGap,
      lostSeconds: null,
    }
    this.gaps.push(gap)
    this.pendingGaps.push({ gap, closedAt: now, deficitBefore })
  }

  private settleGaps(now: Moment): void {
    if (this.pendingGaps.length === 0) return
    const deficit = this.deficitSeconds(now)
    this.pendingGaps = this.pendingGaps.filter((pending) => {
      const age = elapsedMs(pending.closedAt, now)
      if (age < GAP_SETTLE_MS) return true
      // Other gaps close by add to the total, so never more than this gap itself, and the best answer so far counts.
      const { gap } = pending
      gap.lostSeconds = Math.max(0, Math.min(deficit - pending.deficitBefore, gap.lostSeconds ?? gap.gapMs / 1_000))
      return age < GAP_WATCH_MS
    })
  }

  /** Seconds of audio that should have arrived since the first callback but did not. */
  private deficitSeconds(now: Moment): number {
    if (!this.firstCallback) return 0
    return (elapsedMs(this.firstCallback, now) - this.pausedMsAt(now)) / 1_000 - this.audioSeconds
  }

  private pausedMsAt(now: Moment): number {
    return this.pausedMs + (this.pausedSince ? elapsedMs(this.pausedSince, now) : 0)
  }

  private minuteAt(now: Moment): MinuteRow {
    const minute = Math.floor(elapsedMs(this.startedAt, now) / 60_000)
    const current = this.minutes.last()
    if (current && current.minute >= minute) return current
    const row: MinuteRow = {
      minute,
      callbacks: 0,
      silentCallbacks: 0,
      audioSeconds: 0,
      heartbeats: 0,
      maxGapMs: 0,
      peak: 0,
    }
    this.minutes.push(row)
    return row
  }

  private closeSegment(now: Moment): Segment {
    const { startedAt, quietSince, ...segment } = this.segment
    const openPauseMs = this.pausedSince ? elapsedMs(later(this.pausedSince, startedAt), now) : 0
    return {
      ...segment,
      durationMs: elapsedMs(startedAt, now),
      maxQuietMs: this.pausedDuringGap ? segment.maxQuietMs : Math.max(segment.maxQuietMs, elapsedMs(quietSince, now)),
      pausedMs: segment.pausedMs + openPauseMs,
    }
  }
}

function later(a: Moment, b: Moment): Moment {
  return a.mono >= b.mono ? a : b
}

function openSegment(state: string, now: Moment): OpenSegment {
  return {
    state,
    startedAt: now,
    quietSince: now,
    startedAtWall: now.wall,
    durationMs: 0,
    callbacks: 0,
    silentCallbacks: 0,
    audioSeconds: 0,
    heartbeats: 0,
    maxQuietMs: 0,
    pausedMs: 0,
  }
}
