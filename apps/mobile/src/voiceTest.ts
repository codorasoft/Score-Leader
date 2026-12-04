import { AppState, Platform, type AppStateStatus } from 'react-native'
import { CaptureStats, type Moment, type StatsSnapshot } from './diagnostics/captureStats.ts'
import { measureLevel } from './diagnostics/level.ts'
import { buildReport, type LogLine } from './diagnostics/report.ts'
import { Ring } from './diagnostics/ring.ts'
import { AudioApiEngine } from './engine/audioApiEngine.ts'
import type { EngineEvent } from './engine/types.ts'
import { describeMissing, readPermissions } from './permissions.ts'
import { messageOf, VoiceSession } from './session/voiceSession.ts'

// React Native provides it (steady_clock underneath) but its types do not mention it.
declare const performance: { now(): number }

const HEARTBEAT_MS = 1_000
const processStartedAtWall = Date.now()

function now(): Moment {
  return { mono: performance.now(), wall: Date.now() }
}

/** One session, what was measured in it, and the log. All of it lives in memory and dies with the app. */
export class VoiceTest {
  readonly session: VoiceSession
  private readonly engine = new AudioApiEngine()
  private readonly log = new Ring<LogLine>(400)
  private stats: CaptureStats | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null

  constructor() {
    this.session = new VoiceSession({
      engine: this.engine,
      missingPermission: async () => describeMissing(await readPermissions()),
      isAppInBackground: () => AppState.currentState === 'background',
      onCaptureStarting: () => {
        this.stats = new CaptureStats(now(), AppState.currentState ?? 'unknown')
        // A timer of its own: after unlocking, the report shows whether timers ran, apart from whether audio arrived.
        this.heartbeat = setInterval(() => this.stats?.recordHeartbeat(now()), HEARTBEAT_MS)
        this.write('Opening the microphone')
      },
      onAudio: ({ samples, sampleRate }) => {
        this.stats?.recordAudio(now(), samples.length, sampleRate, measureLevel(samples))
      },
      onEngineEvent: (event) => {
        if (event.type === 'notification') this.stats?.recordPaused(now(), event.action === 'pause')
        this.write(describeEvent(event))
        if (event.type !== 'duck') void this.writeEngineState()
      },
      onCaptureEnded: (reason) => {
        if (this.heartbeat) clearInterval(this.heartbeat)
        this.heartbeat = null
        this.stats?.end(now())
        this.write(`Microphone released (${reason})`)
      },
    })
  }

  async start(): Promise<void> {
    await this.session.start()
    const { phase, problem } = this.session.getState()
    if (problem) this.write(problem)
    if (phase === 'recording') await this.writeEngineState()
  }

  appStateChanged(state: AppStateStatus): void {
    this.stats?.recordAppState(now(), state)
    this.write(`App state: ${state}`)
    if (this.session.getState().phase === 'recording') void this.writeEngineState()
    if (state === 'active') {
      this.session.recheckPermission().catch((error: unknown) => {
        this.write(`Could not check the permissions: ${messageOf(error)}`)
      })
    }
  }

  snapshot(): StatsSnapshot | null {
    return this.stats?.snapshot(now()) ?? null
  }

  newestLog(count: number): LogLine[] {
    return this.log.toArray().slice(-count).reverse()
  }

  report(): string {
    return buildReport({
      appInfo: appInfo(this.engine.name),
      processStartedAtWall,
      stats: this.snapshot(),
      log: this.log.toArray(),
      logDropped: this.log.dropped,
    })
  }

  private write(text: string): void {
    this.log.push({ wall: Date.now(), text })
  }

  private async writeEngineState(): Promise<void> {
    try {
      this.write(await this.engine.describeState())
    } catch (error) {
      this.write(`Could not read the recorder state: ${messageOf(error)}`)
    }
  }
}

function describeEvent(event: EngineEvent): string {
  switch (event.type) {
    case 'interruption':
      return `Interruption ${event.phase}${event.phase === 'ended' ? ` (should resume: ${event.shouldResume})` : ''}`
    case 'duck':
      return 'Asked to lower the volume'
    case 'route':
      return `Audio route changed: ${event.reason}`
    case 'error':
      return `Recorder error: ${event.message}`
    case 'notification':
      return `Notification button: ${event.action}`
  }
}

function appInfo(engineName: string): string[] {
  const build = __DEV__ ? 'DEVELOPMENT build (not representative for locked-screen results)' : 'release build'
  const device =
    Platform.OS === 'android'
      ? `Android API ${Platform.Version}, ${Platform.constants.Manufacturer} ${Platform.constants.Model}`
      : `${Platform.OS} ${Platform.Version}`
  return [`${build}; engine ${engineName}`, device]
}
