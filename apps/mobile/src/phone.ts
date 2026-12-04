import {
  BatteryState,
  getBatteryLevelAsync,
  getBatteryStateAsync,
  isBatteryOptimizationEnabledAsync,
  isLowPowerModeEnabledAsync,
} from 'expo-battery'
import { File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'
import type { BatteryReading } from './diagnostics/battery.ts'
import type { TextFiles } from './diagnostics/savedReport.ts'

const BATTERY_STATES: Record<BatteryState, string> = {
  [BatteryState.UNKNOWN]: 'state unknown',
  [BatteryState.UNPLUGGED]: 'on battery',
  [BatteryState.CHARGING]: 'CHARGING',
  [BatteryState.FULL]: 'PLUGGED IN, full',
  [BatteryState.NOT_CHARGING]: 'PLUGGED IN, not charging',
}

export async function readBattery(): Promise<BatteryReading> {
  const [level, state, saver, optimised] = await Promise.all([
    getBatteryLevelAsync(),
    getBatteryStateAsync(),
    isLowPowerModeEnabledAsync(),
    Platform.OS === 'android' ? isBatteryOptimizationEnabledAsync() : null,
  ])
  return { wall: Date.now(), level: level < 0 ? null : level, state: BATTERY_STATES[state], saver, optimised }
}

/** In the app's own private folder. Only SavedReport uses it, and only for text. */
export const privateTextFiles: TextFiles = {
  read: (name) => {
    const file = new File(Paths.document, name)
    return file.exists ? file.textSync() : null
  },
  write: (name, text) => new File(Paths.document, name).writeSync(text),
}
