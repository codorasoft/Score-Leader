import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { firstMissing, keepBlocked } from '../../src/voice/access.ts'
import type { SessionState } from '../../src/voice/session/voiceSession.ts'
import { listeningStatus } from '../../src/voice/status.ts'

const recording: SessionState = { phase: 'recording', paused: false, interrupted: false, problem: null }

describe('what the bar says', () => {
  it('does not mention an interruption while sound arrives', () => {
    // Seen on a phone: another app played a video, the interruption never "ended", and all the audio arrived.
    assert.deepEqual(listeningStatus({ ...recording, interrupted: true }, 'live').lines, ['listen.health.live'])
  })

  it('mentions it when the sound is missing, muted or not known', () => {
    for (const health of ['waiting', 'silent', 'stalled', 'paused', null] as const) {
      assert.ok(listeningStatus({ ...recording, interrupted: true }, health).lines.includes('listen.interrupted'), String(health))
      assert.ok(!listeningStatus(recording, health).lines.includes('listen.interrupted'), String(health))
    }
  })

  it('never looks normal when the microphone is on and nothing comes', () => {
    for (const health of ['silent', 'stalled', 'paused'] as const) assert.equal(listeningStatus(recording, health).tone, 'warning', health)
    assert.equal(listeningStatus(recording, 'live').tone, 'on')
    assert.equal(listeningStatus({ ...recording, phase: 'idle' }, 'live').tone, 'off')
  })
})

describe('permissions', () => {
  it('asks for the microphone first, then for the notification that shows it', () => {
    assert.equal(firstMissing({ microphone: 'askable', notifications: 'askable' }), 'microphone')
    assert.equal(firstMissing({ microphone: 'blocked', notifications: 'granted' }), 'microphone_blocked')
    assert.equal(firstMissing({ microphone: 'granted', notifications: 'askable' }), 'notifications')
    assert.equal(firstMissing({ microphone: 'granted', notifications: 'blocked' }), 'notifications_blocked')
    assert.equal(firstMissing({ microphone: 'granted', notifications: 'granted' }), null)
  })

  it('remembers "blocked" through a plain check, until it is allowed', () => {
    const blocked = { microphone: 'blocked', notifications: 'askable' } as const
    assert.deepEqual(keepBlocked(blocked, { microphone: 'askable', notifications: 'askable' }), blocked)
    assert.equal(keepBlocked(blocked, { microphone: 'granted', notifications: 'askable' }).microphone, 'granted')
    assert.equal(keepBlocked(null, { microphone: 'askable', notifications: 'askable' }).microphone, 'askable')
  })
})
