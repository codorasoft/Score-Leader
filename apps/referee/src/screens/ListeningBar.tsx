import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, StyleSheet, Text, View } from 'react-native'
import { useLocalization } from '../i18n/context.ts'
import { Button } from '../ui/controls.tsx'
import { BOTTOM_SPACE } from '../ui/Page.tsx'
import { COLORS } from '../ui/theme.ts'
import type { Listening } from '../voice/listening.ts'
import { listeningStatus } from '../voice/status.ts'

const REDRAW_MS = 500

/**
 * On every screen for as long as the microphone is on, with Stop. It is below what scrolls, so nothing a referee is about
 * to tap moves when it comes or goes.
 */
export function ListeningBar({ listening }: { listening: Listening }) {
  const { t } = useLocalization()
  const { session } = listening
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const [, redraw] = useState(0)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => listening.appStateChanged(next))
    return () => subscription.remove()
  }, [listening])

  // Only for the eyes. Nothing is measured here, and Android stops this timer in the background.
  const recording = state.phase === 'recording'
  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => redraw((n) => n + 1), REDRAW_MS)
    return () => clearInterval(timer)
  }, [recording])

  if (state.phase === 'idle' && !state.problem) return null
  const { title, tone, lines } = listeningStatus(state, listening.health())
  return (
    <View style={[styles.bar, styles[tone]]}>
      <View style={styles.words} accessibilityLiveRegion="polite">
        <Text style={styles.title}>{t(title)}</Text>
        {state.problem && <Text role="alert" style={styles.line}>{t(`listen.problem.${state.problem.code}`)}</Text>}
        {lines.map((line) => <Text key={line} style={styles.line}>{t(line)}</Text>)}
      </View>
      {state.phase === 'idle'
        ? <Button label={t('listen.close')} onPress={() => session.dismissProblem()} />
        : <Button label={t('listen.stop')} disabled={state.phase === 'stopping'} onPress={() => listening.stopPressed()} />}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 + BOTTOM_SPACE },
  off: { backgroundColor: COLORS.card },
  on: { backgroundColor: COLORS.danger },
  warning: { backgroundColor: COLORS.pause },
  words: { flex: 1 },
  title: { color: COLORS.text, fontSize: 18, fontWeight: '700' },
  line: { color: COLORS.text, fontSize: 15 },
})
