import { StyleSheet } from 'react-native'
import { COLORS } from '../../ui/theme.ts'

/** The match screen's styles, shared by its questions. */
export const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  // Not as wide as its text: Android measures some short Arabic words too narrow, and then drops the last one
  centred: { alignSelf: 'stretch', textAlign: 'center' },
  fill: { flex: 1 },
  side: { flex: 1, borderWidth: 2, borderRadius: 16, padding: 8, alignItems: 'center', backgroundColor: COLORS.card },
  teamName: { color: COLORS.quiet, fontSize: 15, fontWeight: '600' },
  score: { color: COLORS.text, fontSize: 48, fontWeight: '800' },
  clock: { color: COLORS.text, fontSize: 60, fontWeight: '800', textAlign: 'center', fontVariant: ['tabular-nums'] },
  added: { color: COLORS.warning, fontSize: 28, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'] },
  problem: { color: COLORS.text, backgroundColor: COLORS.danger, borderRadius: 12, padding: 12, fontSize: 17, fontWeight: '700' },
  hint: { color: COLORS.quiet, fontSize: 15 },
  text: { color: COLORS.text, fontSize: 17 },
  saved: { color: COLORS.quiet, fontSize: 15 },
  stack: { gap: 12 },
  team: { gap: 8, borderTopWidth: 4, borderRadius: 14, padding: 8, backgroundColor: COLORS.card },
  teamHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  event: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eventTime: { color: COLORS.quiet, fontSize: 15, fontVariant: ['tabular-nums'] },
  countdown: { color: COLORS.text, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  returnNow: { color: COLORS.warning, fontSize: 18, fontWeight: '800' },
})
