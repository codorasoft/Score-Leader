import type { Health } from './captureStats.ts'

const HEALTH_TEXT: Record<Health, string> = {
  waiting: 'waiting for the first audio',
  live: 'audio is arriving',
  silent: 'audio is ALL ZEROS: the system is muting the microphone',
  stalled: 'NO AUDIO is arriving',
  paused: 'paused from the notification, the microphone is still reserved',
}

/**
 * What the banner says under its title. Android reports an interruption when another app starts to play sound, and then
 * never says that it ended. So while audio demonstrably arrives an interruption is not shown; it is still in the log.
 */
export function bannerLines(health: Health | null, interrupted: boolean): string[] {
  return [
    ...(health ? [HEALTH_TEXT[health]] : []),
    ...(interrupted && health !== 'live' ? ['The system reports an interruption.'] : []),
  ]
}
