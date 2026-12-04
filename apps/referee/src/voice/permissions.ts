import { PermissionsAndroid, Platform, type Permission } from 'react-native'
import type { Access, Permissions } from './access.ts'

/** iOS only. Loaded when it is needed: see LazyEngine. */
const audioManager = async () => (await import('react-native-audio-api')).AudioManager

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
  return { microphone: fromIos(await (await audioManager()).checkRecordingPermissions()), notifications: 'granted' }
}

/** Shows the system's questions. Call it only from a button. */
export async function askPermissions(): Promise<Permissions> {
  if (Platform.OS === 'android') {
    const microphone = await askAndroid(MICROPHONE)
    const notifications =
      microphone === 'granted' && NEEDS_NOTIFICATION_PERMISSION ? await askAndroid(NOTIFICATIONS) : null
    return { microphone, notifications: notifications ?? (await readPermissions()).notifications }
  }
  return { microphone: fromIos(await (await audioManager()).requestRecordingPermissions()), notifications: 'granted' }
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
