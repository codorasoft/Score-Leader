import { AppState, Platform, type AppStateStatus } from 'react-native'
import type { BatteryReading } from './diagnostics/battery.ts'
import { CaptureStats, type Moment, type StatsSnapshot } from './diagnostics/captureStats.ts'
import { measureLevel } from './diagnostics/level.ts'
import { buildReport, wasCutShort, type LogLine } from './diagnostics/report.ts'
import { Ring } from './diagnostics/ring.ts'
import { Every, SavedReport } from './diagnostics/savedReport.ts'
import { AudioApiEngine } from './engine/audioApiEngine.ts'
import type { EngineEvent } from './engine/types.ts'
import { describeMissing, readPermissions } from './permissions.ts'
import { privateTextFiles, readBattery } from './phone.ts'
import { messageOf, VoiceSession } from './session/voiceSession.ts'

// React Native provides it (steady_clock underneath) but its types do not mention it.
declare const performance: { now(): number }

const HEARTBEAT_MS = 1_000
/** How much a killed app can lose. */
const SAVE_EVERY_MS = 30_000
/** Start and Stop take each other's place on the screen. Without this, a double tap on one also presses the other. */
const BETWEEN_PRESSES_MS = 1_000
const BATTERY_EVERY_MS = 5 * 60_000
const processStartedAtWall = Date.now()

function now(): Moment {
  return { mono: performance.now(), wall: Date.now() }
}

/**
 * One session, what was measured in it, and the log. It lives in memory; the report is also saved as text, so that
 * an app killed behind the lock screen can still say what happened until then.
 */
export class VoiceTest {
  readonly session: VoiceSession
  private readonly engine = new AudioApiEngine()
  private readonly log = new Ring<LogLine>(400)
  private stats: CaptureStats | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private readonly battery = new Ring<BatteryReading>(80)
  private readonly saved = new SavedReport(privateTextFiles)
  private readonly previous: string | null
  private saveDue = new Every(SAVE_EVERY_MS)
  private batteryDue = new Every(BATTERY_EVERY_MS)
  private saveFailed = false
  private readonly presses = new Every(BETWEEN_PRESSES_MS)

  constructor() {
    this.previous = this.loadPrevious()
    this.session = new VoiceSession({
      engine: this.engine,
      missingPermission: async () => describeMissing(await readPermissions()),
      isAppInBackground: () => AppState.currentState === 'background',
      onCaptureStarting: () => {
        this.stats = new CaptureStats(now(), AppState.currentState ?? 'unknown')
        // A timer of its own: after unlocking, the report shows whether timers ran, apart from whether audio arrived.
        this.heartbeat = setInterval(() => {
          this.stats?.recordHeartbeat(now())
          this.saveAndReadBattery()
        }, HEARTBEAT_MS)
        this.battery.clear()
        this.saveDue = new Every(SAVE_EVERY_MS)
        this.batteryDue = new Every(BATTERY_EVERY_MS)
        this.write('Opening the microphone')
      },
      onAudio: ({ samples, sampleRate }) => {
        this.stats?.recordAudio(now(), samples.length, sampleRate, measureLevel(samples))
        this.saveAndReadBattery()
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
        this.save()
        void this.addBattery().then(() => {
          this.save()
          print(this.ownReport())
        })
      },
    })
  }

  async startPressed(): Promise<void> {
    if (!this.presses.due(now())) return
    await this.session.start()
    const { phase, problem } = this.session.getState()
    if (problem) this.write(problem)
    if (phase === 'recording') await this.writeEngineState()
  }

  stopPressed(): void {
    if (this.presses.due(now())) void this.session.stop('Stop button')
  }

  appStateChanged(state: AppStateStatus): void {
    this.stats?.recordAppState(now(), state)
    this.write(`App state: ${state}`)
    if (this.session.getState().phase === 'recording') {
      this.save()
      void this.writeEngineState()
    }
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

  /** The last run never got to Stop, and its numbers are still here. */
  get previousWasCutShort(): boolean {
    return this.previous !== null && wasCutShort(this.previous)
  }

  report(): string {
    return this.ownReport(this.previous)
  }

  private ownReport(previous: string | null = null): string {
    return buildReport({
      appInfo: appInfo(this.engine.name),
      processStartedAtWall,
      stats: this.snapshot(),
      battery: this.battery.toArray(),
      log: this.log.toArray(),
      logDropped: this.log.dropped,
      previous,
    })
  }

  private loadPrevious(): string | null {
    try {
      const previous = this.saved.load()
      if (previous !== null) print(previous)
      return previous
    } catch (error) {
      this.write(`Could not read the saved report: ${messageOf(error)}`)
      return null
    }
  }

  private saveAndReadBattery(): void {
    if (this.batteryDue.due(now())) void this.addBattery()
    if (this.saveDue.due(now())) this.save()
  }

  private save(): void {
    try {
      this.saved.save(Date.now(), this.ownReport())
      this.saveFailed = false
    } catch (error) {
      if (!this.saveFailed) this.write(`Could not save the report: ${messageOf(error)}`)
      this.saveFailed = true
    }
  }

  private async addBattery(): Promise<void> {
    try {
      this.battery.push(await readBattery())
    } catch (error) {
      this.write(`Could not read the battery: ${messageOf(error)}`)
    }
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

/** To the phone's system log, where scripts/locked-screen-test.ts finds it. Line by line, because long texts get cut there. */
function print(report: string): void {
  for (const line of report.split('\n')) console.log(`[report] ${line}`)
}

function appInfo(engineName: string): string[] {
  const build = __DEV__ ? 'DEVELOPMENT build (not representative for locked-screen results)' : 'release build'
  const device =
    Platform.OS === 'android'
      ? `Android API ${Platform.Version}, ${Platform.constants.Manufacturer} ${Platform.constants.Model}`
      : `${Platform.OS} ${Platform.Version}`
  return [`${build}; engine ${engineName}`, device]
}
