import type { Key } from '../i18n/translate.ts'
import type { Health } from './diagnostics/captureStats.ts'
import type { SessionState } from './session/voiceSession.ts'

export interface ListeningStatus {
  title: Key
  /** `warning`: the microphone is on, and what it should bring does not arrive. */
  tone: 'off' | 'on' | 'warning'
  lines: Key[]
}

/**
 * What the bar says. "On" is only what the app asked for; whether sound arrives is measured, and said apart from it.
 * Android reports an interruption when another app starts to play sound, and then never says that it ended. So while sound
 * demonstrably arrives an interruption is not shown; it is still in the log.
 */
export function listeningStatus({ phase, paused, interrupted }: SessionState, health: Health | null): ListeningStatus {
  if (phase === 'idle') return { title: 'listen.off', tone: 'off', lines: [] }
  if (phase === 'starting') return { title: 'listen.turningOn', tone: 'on', lines: [] }
  if (phase === 'stopping') return { title: 'listen.turningOff', tone: 'on', lines: [] }
  return {
    title: paused ? 'listen.paused' : 'listen.on',
    tone: health === null || health === 'waiting' || health === 'live' ? 'on' : 'warning',
    lines: [
      ...(health ? [`listen.health.${health}` as const] : []),
      ...(interrupted && health !== 'live' ? ['listen.interrupted' as const] : []),
    ],
  }
}
