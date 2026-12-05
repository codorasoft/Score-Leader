import { AppState, Platform } from 'react-native'
import { firstMissing } from './access.ts'
import type { NotificationText } from './engine/audioApiEngine.ts'
import { LazyEngine } from './engine/lazyEngine.ts'
import { Listening } from './listening.ts'
import { readPermissions } from './permissions.ts'
import { privateTextFiles, readBattery } from './phone.ts'

// React Native provides it (steady_clock underneath) but its types do not mention it.
declare const performance: { now(): number }

/** The one place that says what listening runs on. Opens no microphone and asks for nothing. */
export function openListening(notification: () => NotificationText): Listening {
  return new Listening({
    engine: new LazyEngine('react-native-audio-api', async () => {
      const { AudioApiEngine } = await import('./engine/audioApiEngine.ts')
      return new AudioApiEngine(notification)
    }),
    missingPermission: async () => firstMissing(await readPermissions()),
    appState: () => AppState.currentState ?? 'unknown',
    now: () => ({ mono: performance.now(), wall: Date.now() }),
    readBattery,
    files: privateTextFiles,
    appInfo: [
      __DEV__ ? 'DEVELOPMENT build (not representative for locked-screen results)' : 'release build',
      Platform.OS === 'android'
        ? `Android API ${Platform.Version}, ${Platform.constants.Manufacturer} ${Platform.constants.Model}`
        : `${Platform.OS} ${Platform.Version}`,
    ],
    print: (line) => console.log(line),
  })
}
