import type { CaptureEngine, EngineHandlers } from './types.ts'

/**
 * Loads the real engine at the first Start. An audio library that does not load on some phone is then a problem of listening,
 * and not of opening the app and the match that is saved in it.
 */
export class LazyEngine implements CaptureEngine {
  readonly name: string
  private readonly load: () => Promise<CaptureEngine>
  private engine: CaptureEngine | null = null

  constructor(name: string, load: () => Promise<CaptureEngine>) {
    this.name = name
    this.load = load
  }

  async start(handlers: EngineHandlers): Promise<void> {
    this.engine ??= await this.load()
    await this.engine.start(handlers)
  }

  async stop(): Promise<void> {
    await this.engine?.stop()
  }

  isHoldingMicrophone(): boolean {
    return this.engine?.isHoldingMicrophone() ?? false
  }

  async describeState(): Promise<string> {
    return this.engine ? this.engine.describeState() : 'the audio library was not loaded'
  }
}
