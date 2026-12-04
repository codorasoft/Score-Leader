import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bannerLines } from '../../src/voice/diagnostics/banner.ts'

const INTERRUPTION = 'The system reports an interruption.'

describe('banner', () => {
  it('does not mention an interruption while audio arrives', () => {
    // Seen on a phone: another app played a video, the interruption never "ended", and all the audio arrived.
    assert.deepEqual(bannerLines('live', true), ['audio is arriving'])
  })

  it('mentions it when the audio is missing, muted or not known', () => {
    for (const health of ['waiting', 'silent', 'stalled', 'paused', null] as const) {
      assert.ok(bannerLines(health, true).includes(INTERRUPTION), String(health))
      assert.ok(!bannerLines(health, false).includes(INTERRUPTION), String(health))
    }
  })
})
