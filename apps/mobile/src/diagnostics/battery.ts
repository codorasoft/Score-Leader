export interface BatteryReading {
  wall: number
  /** 0..1, or null when the phone does not say. */
  level: number | null
  state: string
  /** Battery saver on Android, Low Power Mode on iOS. */
  saver: boolean
  /** Android: the app is on the default "optimised" setting and not "unrestricted". Null on iOS. */
  optimised: boolean | null
}

export function describeBattery({ level, state, saver, optimised }: BatteryReading): string {
  return [
    level === null ? 'level unknown' : `${Math.round(level * 100)}%`,
    state,
    `battery saver ${saver ? 'ON' : 'off'}`,
    ...(optimised === null ? [] : [optimised ? 'app is battery optimised (the default)' : 'app is unrestricted']),
  ].join('; ')
}
