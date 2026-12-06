/** The web app's team colours, from the shared rules (packages/core). */
export { TEAM_HEX } from '../../../../packages/core/src/teamColors.ts'

export const COLORS = {
  page: '#0b1220',
  card: '#18233a',
  control: '#2a3852',
  line: '#4a5a75',
  text: '#ffffff',
  quiet: '#cdd6e3',
  go: '#15803d',
  pause: '#a16207',
  danger: '#b91c1c',
  warning: '#fdba74',
} as const

/** Outdoors, in a hurry: nothing to tap is lower than this. Android and iOS ask for 48 and 44. */
export const TOUCH = 56
