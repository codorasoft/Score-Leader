import assert from 'node:assert/strict'
import type { CaptureEngine, EngineHandlers } from '../../src/voice/engine/types.ts'

/** Opens and closes only when the test says so, and can fail at either. */
export class FakeEngine implements CaptureEngine {
  readonly name = 'fake'
  holding = false
  starts = 0
  stops = 0
  stopError: Error | null = null
  staysOnAfterStop = false
  handlers: EngineHandlers | null = null
  private settleStart: { open: () => void; fail: (error: Error) => void } | null = null

  start(handlers: EngineHandlers): Promise<void> {
    this.starts += 1
    this.handlers = handlers
    return new Promise((resolve, reject) => {
      this.settleStart = {
        open: () => {
          this.holding = true
          resolve()
        },
        fail: reject,
      }
    })
  }

  open(): void {
    assert.ok(this.settleStart, 'the engine was not asked to start')
    this.settleStart.open()
  }

  fail(message: string): void {
    assert.ok(this.settleStart, 'the engine was not asked to start')
    this.settleStart.fail(new Error(message))
  }

  async stop(): Promise<void> {
    this.stops += 1
    if (!this.staysOnAfterStop) this.holding = false
    if (this.stopError) throw this.stopError
  }

  isHoldingMicrophone(): boolean {
    return this.holding
  }

  async describeState(): Promise<string> {
    return ''
  }
}

export const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
