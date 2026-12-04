import { PermissionsAndroid, Platform, type Permission } from 'react-native'
import { AudioManager } from 'react-native-audio-api'

/** `blocked`: the system will not show its question again, only the phone's settings can change it. */
export type Access = 'granted' | 'askable' | 'blocked'

export interface Permissions {
  microphone: Access
  /** Android 13+: without it the recording notification is not in the notification drawer. */
  notifications: Access
}

const MICROPHONE: Permission = 'android.permission.RECORD_AUDIO'
const NOTIFICATIONS: Permission = 'android.permission.POST_NOTIFICATIONS'
const NEEDS_NOTIFICATION_PERMISSION = Platform.OS === 'android' && Platform.Version >= 33

/** Never shows a dialog. On Android "blocked" is only known after asking, so this says "askable" until then. */
export async function readPermissions(): Promise<Permissions> {
  if (Platform.OS === 'android') {
    const read = async (permission: Permission): Promise<Access> =>
      (await PermissionsAndroid.check(permission)) ? 'granted' : 'askable'
    return {
      microphone: await read(MICROPHONE),
      notifications: NEEDS_NOTIFICATION_PERMISSION ? await read(NOTIFICATIONS) : 'granted',
    }
  }
  return { microphone: fromIos(await AudioManager.checkRecordingPermissions()), notifications: 'granted' }
}

/** Shows the system's questions. Call it only from a button. */
export async function askPermissions(): Promise<Permissions> {
  if (Platform.OS === 'android') {
    const microphone = await askAndroid(MICROPHONE)
    const notifications =
      microphone === 'granted' && NEEDS_NOTIFICATION_PERMISSION ? await askAndroid(NOTIFICATIONS) : null
    return { microphone, notifications: notifications ?? (await readPermissions()).notifications }
  }
  return { microphone: fromIos(await AudioManager.requestRecordingPermissions()), notifications: 'granted' }
}

export function describeMissing({ microphone, notifications }: Permissions): string | null {
  if (microphone === 'blocked') return 'The microphone is blocked. Allow it in the phone settings.'
  if (microphone !== 'granted') return 'The microphone is not allowed yet.'
  if (notifications === 'blocked') return 'Notifications are blocked. Allow them in the phone settings.'
  if (notifications !== 'granted') {
    return 'Notifications are not allowed yet. They are needed so that recording is always visible.'
  }
  return null
}

async function askAndroid(permission: Permission): Promise<Access> {
  const answer = await PermissionsAndroid.request(permission)
  if (answer === 'granted') return 'granted'
  return answer === 'never_ask_again' ? 'blocked' : 'askable'
}

/** iOS asks once. After a "no" only the settings help. */
function fromIos(status: string): Access {
  if (status === 'Granted') return 'granted'
  return status === 'Denied' ? 'blocked' : 'askable'
}
