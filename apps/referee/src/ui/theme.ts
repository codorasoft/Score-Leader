import type { TeamColor } from '../domain/types.ts'

/** The web app's colours (src/index.css and src/lib/teamColors.ts). */
export const TEAM_HEX: Record<TeamColor, string> = {
  green: '#22c55e',
  blue: '#3b82f6',
  yellow: '#facc15',
  orange: '#f97316',
  purple: '#a855f7',
  white: '#f3f4f6',
}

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
