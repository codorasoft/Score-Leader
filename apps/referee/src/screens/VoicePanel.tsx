import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { useLocalization } from '../i18n/context.ts'
import { Button, Card } from '../ui/controls.tsx'
import { COLORS } from '../ui/theme.ts'
import { firstMissing, keepBlocked, type Permissions } from '../voice/access.ts'
import type { Listening } from '../voice/listening.ts'
import { askPermissions, readPermissions } from '../voice/permissions.ts'

/** Long enough that nobody gets there by accident, also not with the phone in a hand that is doing something else. */
const HOLD_MS = 3_000

/**
 * Turns the microphone on, and says plainly that nothing comes of it yet. Stop is in the bar, which is there on every screen of the match.
 * Holding the word "Voice" for three seconds opens the measurements: the phone tests have to run on the very build that referees get.
 */
export function VoicePanel({ listening, onMeasurements }: { listening: Listening; onMeasurements: () => void }) {
  const { t } = useLocalization()
  const { phase } = useSyncExternalStore(listening.session.subscribe, listening.session.getState)
  const { permissions, ask, openSettings } = usePermissions()
  const missing = permissions && firstMissing(permissions)
  // Opened when the finger leaves: if what it lies on goes away before that, React Native loses the next tap
  const held = useRef(false)
  const letGo = () => {
    if (held.current) onMeasurements()
    held.current = false
  }
  return (
    <Card>
      <View style={styles.line}>
        <Pressable
          accessible={false}
          delayLongPress={HOLD_MS}
          onLongPress={() => {
            held.current = true
          }}
          onPressOut={letGo}
        >
          <Text role="heading" style={styles.title}>{t('listen.title')}</Text>
        </Pressable>
        <Text style={styles.badge}>{t('listen.badge')}</Text>
      </View>
      <Text style={styles.explain}>{t('listen.explain')}</Text>
      {phase === 'idle' && missing && (
        <>
          <Text style={styles.missing}>{t(`listen.problem.${missing}`)}</Text>
          {missing.endsWith('_blocked')
            ? <Button label={t('listen.settings')} onPress={openSettings} />
            : <Button label={t('listen.allow')} onPress={ask} />}
        </>
      )}
      {phase === 'idle' && permissions && !missing && <Button label={t('listen.start')} onPress={() => void listening.startPressed()} />}
    </Card>
  )
}

/** Asks only when told to. Reads them again whenever the app comes back, because the settings may have changed them. */
function usePermissions() {
  const [permissions, setPermissions] = useState<Permissions | null>(null)
  const failed = useCallback((error: unknown) => console.warn('Permissions', error), [])
  useEffect(() => {
    let mounted = true
    const read = () => {
      readPermissions().then((next) => {
        if (mounted) setPermissions((known) => keepBlocked(known, next))
      }, failed)
    }
    read()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') read()
    })
    return () => {
      mounted = false
      subscription.remove()
    }
  }, [failed])
  return {
    permissions,
    ask: () => {
      askPermissions().then(setPermissions, failed)
    },
    openSettings: () => {
      // Forgotten on purpose: what is blocked now may not be when he comes back.
      const before = permissions
      setPermissions(null)
      Linking.openSettings().catch((error: unknown) => {
        setPermissions(before)
        failed(error)
      })
    },
  }
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { color: COLORS.quiet, fontSize: 17, fontWeight: '700' },
  badge: { color: COLORS.page, backgroundColor: COLORS.warning, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, fontSize: 14, fontWeight: '700' },
  explain: { color: COLORS.quiet, fontSize: 15 },
  missing: { color: COLORS.text, fontSize: 16 },
})
