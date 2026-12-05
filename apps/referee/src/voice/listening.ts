import type { BatteryReading } from './diagnostics/battery.ts'
import { CaptureStats, type Health, type Moment } from './diagnostics/captureStats.ts'
import { measureLevel } from './diagnostics/level.ts'
import { buildReport, wasCutShort, type LogLine } from './diagnostics/report.ts'
import { Ring } from './diagnostics/ring.ts'
import { Every, SavedReport, type TextFiles } from './diagnostics/savedReport.ts'
import type { CaptureEngine, EngineEvent } from './engine/types.ts'
import { messageOf, VoiceSession, type Missing } from './session/voiceSession.ts'

const HEARTBEAT_MS = 1_000
/** How much a killed app can lose. */
const SAVE_EVERY_MS = 30_000
/** A double tap on Start must not also press Stop, wherever the screen puts the two. */
const BETWEEN_PRESSES_MS = 1_000
const BATTERY_EVERY_MS = 5 * 60_000

export interface ListeningDeps {
  engine: CaptureEngine
  missingPermission: () => Promise<Missing | null>
  /** React Native's AppState: "active", "background" and others. */
  appState: () => string
  now: () => Moment
  readBattery: () => Promise<BatteryReading>
  files: TextFiles
  /** The first lines of the report: which build, which phone. */
  appInfo: string[]
  /** One line for the phone's system log. */
  print: (line: string) => void
}

/**
 * The microphone for one open match: the session, what is measured in it, and the log of both.
 *
 * It knows nothing about the match and can't reach it: nothing in this folder imports the match's code or storage
 * (tests/voice/listening.check.ts looks). The sound is measured and dropped. The numbers live in memory; the report
 * is also saved as text in a file of its own, so that an app the phone has killed can still say what happened until then.
 */
export class Listening {
  readonly session: VoiceSession
  private readonly deps: ListeningDeps
  private readonly startedAtWall: number
  private readonly log = new Ring<LogLine>(400)
  private stats: CaptureStats | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private readonly battery = new Ring<BatteryReading>(80)
  private readonly saved: SavedReport
  private readonly previous: string | null
  private saveDue = new Every(SAVE_EVERY_MS)
  private batteryDue = new Every(BATTERY_EVERY_MS)
  private saveFailed = false
  private measuringFailed = false
  private readonly presses = new Every(BETWEEN_PRESSES_MS)

  constructor(deps: ListeningDeps) {
    this.deps = deps
    this.startedAtWall = deps.now().wall
    this.saved = new SavedReport(deps.files)
    this.previous = this.loadPrevious()
    this.session = new VoiceSession({
      engine: deps.engine,
      missingPermission: deps.missingPermission,
      isAppInBackground: () => deps.appState() === 'background',
      onCaptureStarting: () => this.safely(() => this.captureStarting()),
      onAudio: (chunk) => this.safely(() => {
        const { samples, sampleRate } = chunk
        this.stats?.recordAudio(deps.now(), samples.length, sampleRate, measureLevel(samples))
        this.saveAndReadBattery()
      }),
      onEngineEvent: (event) => this.safely(() => {
        if (event.type === 'notification') this.stats?.recordPaused(deps.now(), event.action === 'pause')
        this.write(describeEvent(event))
        if (event.type !== 'duck') void this.writeEngineState()
      }),
      onCaptureEnded: (reason) => this.safely(() => this.captureEnded(reason)),
    })
    let problem = this.session.getState().problem
    this.session.subscribe(() => {
      const next = this.session.getState().problem
      if (next && next !== problem) this.write(`Problem: ${next.code}${next.detail ? ` (${next.detail})` : ''}`)
      problem = next
    })
  }

  async startPressed(): Promise<void> {
    if (!this.presses.due(this.deps.now())) return
    await this.session.start()
    if (this.session.getState().phase === 'recording') await this.writeEngineState()
  }

  stopPressed(): void {
    if (this.presses.due(this.deps.now())) void this.session.stop('Stop button')
  }

  appStateChanged(state: string): void {
    this.safely(() => {
      this.stats?.recordAppState(this.deps.now(), state)
      this.write(`App state: ${state}`)
      if (this.session.getState().phase === 'recording') {
        this.save()
        void this.writeEngineState()
      }
    })
    if (state === 'active') {
      this.session.recheckPermission().catch((error: unknown) => {
        this.write(`Could not check the permissions: ${messageOf(error)}`)
      })
    }
  }

  /** Whether sound really arrives. Null before the first session. */
  health(): Health | null {
    return this.stats?.healthAt(this.deps.now()) ?? null
  }

  /** The last run of the app never got to Stop, and its numbers are still here. */
  get previousWasCutShort(): boolean {
    return this.previous !== null && wasCutShort(this.previous)
  }

  report(): string {
    return this.ownReport(this.previous)
  }

  private captureStarting(): void {
    this.stats = new CaptureStats(this.deps.now(), this.deps.appState())
    // A timer of its own: after unlocking, the report shows whether timers ran, apart from whether audio arrived.
    this.heartbeat = setInterval(() => this.safely(() => {
      this.stats?.recordHeartbeat(this.deps.now())
      this.saveAndReadBattery()
    }), HEARTBEAT_MS)
    this.battery.clear()
    this.saveDue = new Every(SAVE_EVERY_MS)
    this.batteryDue = new Every(BATTERY_EVERY_MS)
    this.write('Opening the microphone')
  }

  private captureEnded(reason: string): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
    this.stats?.end(this.deps.now())
    this.write(`Microphone released (${reason})`)
    this.save()
    void this.addBattery().then(() => {
      this.save()
      this.print(this.ownReport())
    })
  }

  /** The measuring must not end the listening, and not the app either: React Native closes it for an error that nobody caught. */
  private safely(measure: () => void): void {
    try {
      measure()
    } catch (error) {
      if (!this.measuringFailed) this.write(`Measuring failed: ${messageOf(error)}`)
      this.measuringFailed = true
    }
  }

  private ownReport(previous: string | null = null): string {
    return buildReport({
      appInfo: [...this.deps.appInfo, `engine ${this.deps.engine.name}`],
      processStartedAtWall: this.startedAtWall,
      stats: this.stats?.snapshot(this.deps.now()) ?? null,
      battery: this.battery.toArray(),
      log: this.log.toArray(),
      logDropped: this.log.dropped,
      previous,
    })
  }

  private loadPrevious(): string | null {
    try {
      const previous = this.saved.load()
      if (previous !== null && wasCutShort(previous)) this.print(previous)
      return previous
    } catch (error) {
      this.write(`Could not read the saved report: ${messageOf(error)}`)
      return null
    }
  }

  private saveAndReadBattery(): void {
    if (this.batteryDue.due(this.deps.now())) void this.addBattery()
    if (this.saveDue.due(this.deps.now())) this.save()
  }

  private save(): void {
    try {
      this.saved.save(this.deps.now().wall, this.ownReport())
      this.saveFailed = false
    } catch (error) {
      if (!this.saveFailed) this.write(`Could not save the report: ${messageOf(error)}`)
      this.saveFailed = true
    }
  }

  private async addBattery(): Promise<void> {
    try {
      this.battery.push(await this.deps.readBattery())
    } catch (error) {
      this.write(`Could not read the battery: ${messageOf(error)}`)
    }
  }

  private write(text: string): void {
    this.log.push({ wall: this.deps.now().wall, text })
  }

  private async writeEngineState(): Promise<void> {
    try {
      this.write(await this.deps.engine.describeState())
    } catch (error) {
      this.write(`Could not read the recorder state: ${messageOf(error)}`)
    }
  }

  /** Where scripts/locked-screen-test.ts finds it. Line by line, because long texts get cut there. */
  private print(report: string): void {
    for (const line of report.split('\n')) this.deps.print(`[report] ${line}`)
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
