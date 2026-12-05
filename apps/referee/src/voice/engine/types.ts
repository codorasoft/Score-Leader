export interface AudioChunk {
  /** Mono samples in -1..1. Only valid inside the callback; nothing keeps or stores them. */
  samples: ArrayLike<number>
  sampleRate: number
}

export type EngineEvent =
  | { type: 'interruption'; phase: 'began' | 'ended'; shouldResume: boolean }
  | { type: 'duck' }
  | { type: 'route'; reason: string }
  | { type: 'error'; message: string }
  /** The recording notification changed the recorder itself, with or without JS. */
  | { type: 'notification'; action: 'pause' | 'resume' | 'stop' }

export interface EngineHandlers {
  onAudio: (chunk: AudioChunk) => void
  onEvent: (event: EngineEvent) => void
}

/** The only thing the session knows about an audio library. */
export interface CaptureEngine {
  readonly name: string
  /**
   * Resolves once the microphone is open. When it rejects, it has already undone whatever it did.
   * It must be called with the app on screen: Android refuses a microphone service otherwise.
   */
  start(handlers: EngineHandlers): Promise<void>
  /** Safe in any state. Rejects when a step failed; isHoldingMicrophone() then says what is left. */
  stop(): Promise<void>
  /** Asked of the native recorder, not remembered by JS: true while recording or paused. */
  isHoldingMicrophone(): boolean
  /** One line for the log. Kinds of device only: a headset's name often carries its owner's name. */
  describeState(): Promise<string>
}
