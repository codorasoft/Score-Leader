import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import type { CaptureEngine, EngineEvent, EngineHandlers } from '../../src/voice/engine/types.ts'
import { VoiceSession } from '../../src/voice/session/voiceSession.ts'

/** Opens and closes only when the test says so, and can fail at either. */
class FakeEngine implements CaptureEngine {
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

const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('voice session', () => {
  let engine: FakeEngine
  let missing: string | null
  let background: boolean
  let calls: string[]
  let events: EngineEvent[]
  let chunks: number
  let session: VoiceSession

  beforeEach(() => {
    engine = new FakeEngine()
    missing = null
    background = false
    calls = []
    events = []
    chunks = 0
    session = new VoiceSession({
      engine,
      missingPermission: async () => missing,
      isAppInBackground: () => background,
      onAudio: () => {
        chunks += 1
      },
      onEngineEvent: (event) => events.push(event),
      onCaptureStarting: () => calls.push('starting'),
      onCaptureEnded: (reason) => calls.push(`ended: ${reason}`),
    })
  })

  const phase = () => session.getState().phase

  async function record(): Promise<void> {
    const started = session.start()
    await settle()
    engine.open()
    await started
    assert.equal(phase(), 'recording')
  }

  it('does nothing until Start is pressed', async () => {
    await settle()
    assert.equal(phase(), 'idle')
    assert.equal(engine.starts, 0)
    await session.stop('nothing to stop')
    assert.equal(engine.stops, 0)
    assert.deepEqual(calls, [])
  })

  it('starts once for a double tap and stops once for another', async () => {
    void session.start()
    void session.start()
    await settle()
    engine.open()
    await settle()
    void session.start()
    await settle()
    assert.equal(engine.starts, 1)
    assert.equal(phase(), 'recording')

    void session.stop('button')
    await session.stop('button again')
    assert.equal(engine.stops, 1)
    assert.equal(phase(), 'idle')
    assert.deepEqual(calls, ['starting', 'ended: button'])
  })

  it('never opens the microphone without permission or from the background', async () => {
    missing = 'The microphone is not allowed yet.'
    await session.start()
    assert.deepEqual(session.getState(), { phase: 'idle', paused: false, interrupted: false, problem: missing })
    missing = null
    background = true
    await session.start()
    assert.match(session.getState().problem ?? '', /on screen/)
    assert.equal(engine.starts, 0)
    assert.deepEqual(calls, [])
  })

  it('goes back to idle when starting fails, and can start again', async () => {
    const started = session.start()
    await settle()
    engine.fail('microphone busy')
    await started
    assert.equal(phase(), 'idle')
    assert.equal(session.getState().problem, 'Could not start: microphone busy')
    assert.deepEqual(calls, ['starting', 'ended: start failed'])
    await record()
    assert.equal(session.getState().problem, null)
  })

  it('does not claim the microphone is off when a failed start left it on', async () => {
    const started = session.start()
    await settle()
    engine.holding = true
    engine.fail('half open')
    await started
    assert.equal(phase(), 'recording')
    assert.match(session.getState().problem ?? '', /STILL ON/)
    await session.stop('button')
    assert.equal(phase(), 'idle')
  })

  it('closes the microphone again when stopped while it was opening', async () => {
    void session.start()
    await settle()
    const stopped = session.stop('changed my mind')
    assert.equal(phase(), 'stopping')
    assert.equal(engine.stops, 0)
    engine.open()
    await stopped
    assert.equal(engine.holding, false)
    assert.equal(phase(), 'idle')
    assert.deepEqual(calls, ['starting', 'ended: changed my mind'])
  })

  it('ends cleanly when stopped while a start was about to fail', async () => {
    void session.start()
    await settle()
    const stopped = session.stop('button')
    engine.fail('too late')
    await stopped
    assert.equal(phase(), 'idle')
    assert.deepEqual(calls, ['starting', 'ended: button'])
  })

  it('never opens the microphone when stopped during the permission check', async () => {
    void session.start()
    await session.stop('button')
    assert.equal(phase(), 'idle')
    assert.equal(engine.starts, 0)
    assert.deepEqual(calls, [])
  })

  it('keeps saying "recording" while the native recorder could not be stopped', async () => {
    await record()
    engine.stopError = new Error('native refused')
    engine.staysOnAfterStop = true
    await session.stop('button')
    assert.equal(phase(), 'recording')
    assert.match(session.getState().problem ?? '', /STILL ON/)
    engine.stopError = null
    engine.staysOnAfterStop = false
    await session.stop('button')
    assert.equal(phase(), 'idle')
  })

  it('is idle, with the problem shown, when only the cleanup after the microphone failed', async () => {
    await record()
    engine.stopError = new Error('notification: gone')
    await session.stop('button')
    assert.equal(phase(), 'idle')
    assert.match(session.getState().problem ?? '', /notification: gone/)
  })

  it('follows the buttons in the notification', async () => {
    await record()
    engine.handlers?.onEvent({ type: 'notification', action: 'pause' })
    assert.equal(session.getState().paused, true)
    engine.handlers?.onEvent({ type: 'notification', action: 'resume' })
    assert.equal(session.getState().paused, false)
    engine.holding = false
    engine.handlers?.onEvent({ type: 'notification', action: 'stop' })
    await settle()
    assert.equal(phase(), 'idle')
    assert.deepEqual(calls, ['starting', 'ended: Stop in the notification'])
  })

  it('shows an interruption and stays in the session', async () => {
    await record()
    engine.handlers?.onEvent({ type: 'interruption', phase: 'began', shouldResume: false })
    assert.equal(session.getState().interrupted, true)
    assert.equal(phase(), 'recording')
    engine.handlers?.onEvent({ type: 'interruption', phase: 'ended', shouldResume: true })
    assert.equal(session.getState().interrupted, false)
  })

  it('cleans up when the recorder dies, but not for an error it survived', async () => {
    await record()
    engine.handlers?.onEvent({ type: 'error', message: 'one buffer lost' })
    await settle()
    assert.equal(phase(), 'recording')
    engine.holding = false
    engine.handlers?.onEvent({ type: 'error', message: 'device gone' })
    await settle()
    assert.equal(phase(), 'idle')
    assert.match(session.getState().problem ?? '', /device gone/)
    assert.equal(events.length, 2)
  })

  it('stops when the permission is taken away', async () => {
    await record()
    await session.recheckPermission()
    assert.equal(phase(), 'recording')
    missing = 'The microphone is blocked.'
    await session.recheckPermission()
    assert.equal(phase(), 'idle')
    assert.equal(session.getState().problem, missing)
    assert.equal(engine.holding, false)
  })

  it('ignores audio and events from an earlier session', async () => {
    await record()
    const earlier = engine.handlers
    const chunk = { samples: [0], sampleRate: 16_000 }
    earlier?.onAudio(chunk)
    await session.stop('button')
    earlier?.onAudio(chunk)
    await record()
    earlier?.onAudio(chunk)
    earlier?.onEvent({ type: 'notification', action: 'stop' })
    await settle()
    assert.equal(chunks, 1)
    assert.equal(phase(), 'recording')
  })
})
