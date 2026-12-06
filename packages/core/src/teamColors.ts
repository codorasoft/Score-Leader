import type { TeamColor } from './types.ts'

// Teams get colours in this order. Red is left out: the league's teams were moved from red to green.
export const TEAM_COLORS: readonly TeamColor[] = ['green', 'blue', 'yellow', 'orange', 'purple', 'white']

// Each colour as a hex value, for share images (canvas) and the mobile app. The web's Tailwind classes for the same
// colours stay in src/lib/teamColors.ts: class names must be written out in full where Tailwind looks for them.
export const TEAM_HEX: Readonly<Record<TeamColor, string>> = {
  green: '#22c55e',
  blue: '#3b82f6',
  yellow: '#facc15',
  orange: '#f97316',
  purple: '#a855f7',
  white: '#f3f4f6',
}
