import { describeBattery, type BatteryReading } from './battery.ts'
import { GAP_BUCKETS_MS, GAP_THRESHOLD_MS, type Gap, type Segment, type StatsSnapshot } from './captureStats.ts'
import { toDbfs } from './level.ts'

export interface LogLine {
  wall: number
  text: string
}

export interface ReportInput {
  appInfo: string[]
  processStartedAtWall: number
  stats: StatsSnapshot | null
  battery: BatteryReading[]
  log: LogLine[]
  logDropped: number
  /** The report an earlier run of the app left on disk. */
  previous: string | null
}

/** scripts/adbOutput.ts looks for it. */
export const REPORT_TITLE = 'Microphone measurements (text only, contains no audio)'

const STILL_RUNNING = '(STILL RUNNING)'

/** A saved report of a session that never got to its end: the app was killed, or closed while recording. */
export function wasCutShort(saved: string): boolean {
  return saved.includes(`== Session ${STILL_RUNNING} ==`)
}

export function clockTime(wall: number): string {
  const date = new Date(wall)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

export function seconds(ms: number): string {
  return `${(ms / 1_000).toFixed(1)} s`
}

/**
 * What one stretch of time showed, in words. It describes; it does not say whether that is good
 * enough. Judging a run is the tester's job, with the criteria in docs/voice-experiments.md.
 */
export function describeSegment(segment: Segment): string {
  const activeSeconds = Math.max(0, segment.durationMs - segment.pausedMs) / 1_000
  const timers = `JS timer ran ${segment.heartbeats} of about ${Math.floor(segment.durationMs / 1_000)} times`
  // A callback brings 100 ms of audio that was captured before it, so in a moment like this a percentage is nonsense.
  if (activeSeconds < 1) return 'too short to tell'
  if (segment.callbacks === 0) return `NO audio callbacks reached JS; ${timers}`
  const coverage = Math.round((segment.audioSeconds / activeSeconds) * 100)
  const silent = Math.round((segment.silentCallbacks / segment.callbacks) * 100)
  const parts = [
    `audio for ${coverage}% of the time`,
    `longest quiet ${seconds(segment.maxQuietMs)}`,
    silent > 0 ? `${silent}% of callbacks were ALL ZEROS` : 'no zero-only callbacks',
    timers,
  ]
  return parts.join('; ')
}

export function describeGap(gap: Gap): string {
  if (gap.paused) return 'paused from the notification'
  if (gap.lostSeconds === null) return 'too recent to judge'
  const gapSeconds = gap.gapMs / 1_000
  const verdict =
    gap.lostSeconds < gapSeconds * 0.2
      ? 'audio arrived late but is complete (capture went on, JS was held up)'
      : gap.lostSeconds > gapSeconds * 0.8
        ? 'audio is missing (capture stopped, or was thrown away before JS)'
        : 'part of the audio is missing'
  const slept = gap.gapMs - gap.monoGapMs > 1_000 ? `; the CPU slept about ${seconds(gap.gapMs - gap.monoGapMs)}` : ''
  return `${verdict}; ${gap.lostSeconds.toFixed(1)} s lost${slept}`
}

export function buildReport(input: ReportInput): string {
  const { appInfo, processStartedAtWall, stats, battery, log, logDropped, previous } = input
  const lines = [
    REPORT_TITLE,
    ...appInfo,
    `App process started ${new Date(processStartedAtWall).toISOString()} (later than the test began = the app was killed)`,
    '',
    ...(stats ? statsLines(stats) : ['No session since the app started.']),
    '',
    '== Battery, at the start, about every 5 minutes and at the end ==',
    ...battery.map((reading) => `${clockTime(reading.wall)} ${describeBattery(reading)}`),
    '',
    `== Log (${log.length} lines, ${logDropped} older ones dropped) ==`,
    ...log.map(({ wall, text }) => `${clockTime(wall)} ${text}`),
    ...(previous === null ? [] : ['', '#### Saved by an earlier run of the app ####', previous]),
  ]
  return lines.join('\n')
}

function statsLines(stats: StatsSnapshot): string[] {
  const expected = Math.max(0, Math.max(stats.wallSeconds, stats.monoSeconds) - stats.pausedSeconds)
  const coverage = expected > 0 ? (stats.audioSeconds / expected) * 100 : 0
  const bucketNames = GAP_BUCKETS_MS.map((limit) => `<${limit}`).concat(`>=${GAP_BUCKETS_MS.at(-1)}`)
  return [
    `== Session ${stats.ended ? '(stopped)' : STILL_RUNNING} ==`,
    `Started ${new Date(stats.startedAt.wall).toISOString()}, numbers taken ${new Date(stats.takenAt.wall).toISOString()}`,
    `Wall clock ${stats.wallSeconds.toFixed(1)} s; monotonic clock ${stats.monoSeconds.toFixed(1)} s (a big difference on Android = the CPU slept); paused ${stats.pausedSeconds.toFixed(1)} s`,
    `Audio received ${stats.audioSeconds.toFixed(1)} s = ${coverage.toFixed(1)}% of the time`,
    `Callbacks ${stats.callbacks}; first after ${ms(stats.firstCallbackAfterMs)}; last one ${ms(stats.lastCallbackAgeMs)} before the numbers were taken`,
    `Zero-only callbacks ${stats.silentCallbacks}; longest run of zeros ${seconds(stats.longestSilenceMs)}`,
    `Gaps over ${GAP_THRESHOLD_MS} ms: ${stats.gapsOverThreshold}; longest ${seconds(stats.maxGapMs)}`,
    `Gap histogram (ms): ${stats.gapHistogram.map((count, i) => `${bucketNames[i]}: ${count}`).join(', ')}`,
    `JS timer (every 1 s): ran ${stats.heartbeats} times; longest gap ${seconds(stats.maxHeartbeatGapMs)}`,
    '',
    `== By app state (${stats.segmentsDropped} older ones dropped) ==`,
    ...stats.segments.map(
      (segment) =>
        `${clockTime(segment.startedAtWall)} ${segment.state} for ${seconds(segment.durationMs)}: ${describeSegment(segment)}`,
    ),
    '',
    `== Gaps over ${GAP_THRESHOLD_MS} ms (${stats.gapsDropped} older ones dropped) ==`,
    ...stats.gaps.map((gap) => `${clockTime(gap.endedAtWall)} after ${seconds(gap.gapMs)}: ${describeGap(gap)}`),
    '',
    `== By minute; a missing minute = no JS ran at all (${stats.minutesDropped} older ones dropped) ==`,
    'min | callbacks | zero-only | audio s | longest gap | peak | JS timer',
    ...stats.minutes.map(
      (row) =>
        `${row.minute} | ${row.callbacks} | ${row.silentCallbacks} | ${row.audioSeconds.toFixed(1)} | ${seconds(row.maxGapMs)} | ${toDbfs(row.peak)} | ${row.heartbeats}`,
    ),
    '',
    '== Last callbacks: wall clock, monotonic ms, frames, rms, peak ==',
    ...stats.recentCallbacks.map(
      (item) =>
        `${new Date(item.wall).toISOString().slice(11, 23)}Z ${item.mono.toFixed(0)} ${item.frames} ${toDbfs(item.rms)} ${toDbfs(item.peak)}`,
    ),
  ]
}

function ms(value: number | null): string {
  return value === null ? 'never' : `${Math.round(value)} ms`
}
