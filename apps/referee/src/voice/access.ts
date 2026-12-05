import type { Missing } from './session/voiceSession.ts'

/** `blocked`: the system will not show its question again, only the phone's settings can change it. */
export type Access = 'granted' | 'askable' | 'blocked'

export interface Permissions {
  microphone: Access
  /** Android 13+: without it the recording notification is not in the notification drawer. */
  notifications: Access
}

export function firstMissing({ microphone, notifications }: Permissions): Missing | null {
  if (microphone !== 'granted') return microphone === 'blocked' ? 'microphone_blocked' : 'microphone'
  if (notifications !== 'granted') return notifications === 'blocked' ? 'notifications_blocked' : 'notifications'
  return null
}

/** "Blocked" is only learned by asking. A plain check must not turn it back into "askable". */
export function keepBlocked(known: Permissions | null, next: Permissions): Permissions {
  const keep = (key: keyof Permissions) => known?.[key] === 'blocked' && next[key] === 'askable' ? 'blocked' : next[key]
  return { microphone: keep('microphone'), notifications: keep('notifications') }
}
