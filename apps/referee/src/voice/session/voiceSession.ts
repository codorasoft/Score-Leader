import type { AudioChunk, CaptureEngine, EngineEvent } from '../engine/types.ts'

export type Phase = 'idle' | 'starting' | 'recording' | 'stopping'

/** What has to be allowed first. `_blocked`: the system does not ask any more, only the phone's settings help. */
export type Missing = 'microphone' | 'microphone_blocked' | 'notifications' | 'notifications_blocked'

/** Codes, because the screen says them in two languages. */
export interface Problem {
  code: Missing | 'permission_check_failed' | 'not_on_screen' | 'start_failed' | 'stop_failed' | 'still_on' | 'recorder_stopped'
  /** What the system said, for the log. */
  detail?: string
}

export interface SessionState {
  phase: Phase
  /** Paused from the Android notification. The microphone is still held. */
  paused: boolean
  /** The system took the audio session (a call, the assistant, another app). */
  interrupted: boolean
  problem: Problem | null
}

export interface SessionDeps {
  engine: CaptureEngine
  /** Null when everything is allowed. Never shows a dialog. */
  missingPermission: () => Promise<Missing | null>
  isAppInBackground: () => boolean
  onAudio: (chunk: AudioChunk) => void
  onEngineEvent: (event: EngineEvent) => void
  /** Just before the microphone opens, and once it is released (also after a failed start). */
  onCaptureStarting: () => void
  onCaptureEnded: (reason: string) => void
}

const IDLE: SessionState = { phase: 'idle', paused: false, interrupted: false, problem: null }

/**
 * Start and Stop for one microphone. It only ever starts from start(); nothing restarts it.
 *
 * - A second start() while one is under way does nothing, and stop() can be called at any time,
 *   any number of times: during a start it waits for the microphone to open and closes it again.
 * - The state never says "idle" while the native recorder still holds the microphone.
 */
export class VoiceSession {
  private readonly deps: SessionDeps
  private readonly listeners = new Set<() => void>()
  private state: SessionState = IDLE
  /** Goes up with every start, so a callback from an earlier one is recognised and ignored. */
  private generation = 0
  /** From just before the microphone opens until it is known to be released. */
  private capturing = false
  private starting: Promise<void> | null = null
  private stopping: Promise<void> | null = null

  constructor(deps: SessionDeps) {
    this.deps = deps
  }

  readonly getState = (): SessionState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start(): Promise<void> {
    if (this.state.phase !== 'idle') return this.starting ?? Promise.resolve()
    this.setState({ ...IDLE, phase: 'starting' })
    this.generation += 1
    this.starting = this.runStart(this.generation).finally(() => {
      this.starting = null
    })
    return this.starting
  }

  stop(reason: string): Promise<void> {
    if (this.state.phase === 'idle') return Promise.resolve()
    if (this.stopping) return this.stopping
    this.setState({ ...this.state, phase: 'stopping' })
    this.stopping = this.runStop(reason).finally(() => {
      this.stopping = null
    })
    return this.stopping
  }

  /** The person has read it. One that says the microphone is still on stays. */
  dismissProblem(): void {
    if (this.state.phase === 'idle' && this.state.problem) this.setState(IDLE)
  }

  /** Back on screen: the system may have taken a permission away without ending the app. */
  async recheckPermission(): Promise<void> {
    if (this.state.phase !== 'recording') return
    const missing = await this.deps.missingPermission()
    if (missing && this.state.phase === 'recording') {
      await this.stop('permission taken away')
      this.report({ code: missing })
    }
  }

  private async runStart(generation: number): Promise<void> {
    let problem: Problem | null
    try {
      const missing = await this.deps.missingPermission()
      problem = missing ? { code: missing } : this.deps.isAppInBackground() ? { code: 'not_on_screen' } : null
    } catch (error) {
      problem = { code: 'permission_check_failed', detail: messageOf(error) }
    }
    // Stopped while the permission check ran: the microphone was never touched.
    if (problem || this.state.phase !== 'starting') {
      if (this.state.phase === 'starting') this.setState({ ...IDLE, problem })
      return
    }

    this.capturing = true
    this.deps.onCaptureStarting()
    try {
      await this.deps.engine.start({
        onAudio: (chunk) => {
          if (generation === this.generation && this.state.phase !== 'idle') this.deps.onAudio(chunk)
        },
        onEvent: (event) => {
          if (generation === this.generation) this.handleEvent(event)
        },
      })
    } catch (error) {
      // Stopped meanwhile: runStop() is waiting for this and finishes the job.
      if (this.state.phase === 'starting') this.settle('start failed', { code: 'start_failed', detail: messageOf(error) })
      return
    }
    // Stopped while the microphone was opening: runStop() is waiting for this and closes it.
    if (this.state.phase === 'starting') this.setState({ ...this.state, phase: 'recording' })
  }

  private async runStop(reason: string): Promise<void> {
    if (this.starting) await this.starting
    if (!this.capturing) {
      this.setState(IDLE)
      return
    }
    let failure: Problem | null = null
    try {
      await this.deps.engine.stop()
    } catch (error) {
      failure = { code: 'stop_failed', detail: messageOf(error) }
    }
    this.settle(reason, failure)
  }

  /** Back to idle, but only if the native recorder really let go of the microphone. */
  private settle(reason: string, failure: Problem | null): void {
    if (failure && this.deps.engine.isHoldingMicrophone()) {
      this.setState({
        ...this.state,
        phase: 'recording',
        problem: { ...failure, code: 'still_on' },
      })
      return
    }
    this.capturing = false
    this.deps.onCaptureEnded(reason)
    this.setState({ ...IDLE, problem: failure })
  }

  private handleEvent(event: EngineEvent): void {
    this.deps.onEngineEvent(event)
    if (this.state.phase === 'idle') return
    if (event.type === 'interruption') {
      this.setState({ ...this.state, interrupted: event.phase === 'began' })
    } else if (event.type === 'notification') {
      if (event.action === 'stop') void this.stop('Stop in the notification')
      else this.setState({ ...this.state, paused: event.action === 'pause' })
    } else if (event.type === 'error' && this.state.phase === 'recording' && !this.deps.engine.isHoldingMicrophone()) {
      // The recorder gave up by itself. Clean up, so the notification and the screen do not go on saying "recording".
      void this.stop('recorder error').then(() => this.report({ code: 'recorder_stopped', detail: event.message }))
    }
  }

  private report(problem: Problem): void {
    if (this.state.phase === 'idle') this.setState({ ...this.state, problem })
  }

  private setState(next: SessionState): void {
    this.state = next
    for (const listener of this.listeners) listener()
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
