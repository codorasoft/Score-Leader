import { useEffect, useRef, type ReactNode } from 'react'
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native'
import type { TeamColor } from '../domain/types.ts'
import { useLocalization } from '../i18n/context.ts'
import { COLORS, TEAM_HEX, TOUCH } from './theme.ts'
import type { NotLoaded } from './useLoad.ts'

const TONES = { plain: COLORS.control, go: COLORS.go, pause: COLORS.pause, danger: COLORS.danger } as const

/** The symbol in front of a label is for the eyes. A screen reader would say "soccer ball goal". */
const spoken = (label: string) => label.replace(/^(?:[▶⏸⚽↶↔🎙🟨🟥]\ufe0f?\s*)+/u, '')

export function Button({ label, detail, tone = 'plain', big = false, disabled = false, onPress, style }: {
  label: string
  detail?: string
  tone?: keyof typeof TONES
  big?: boolean
  disabled?: boolean
  onPress: () => void
  style?: StyleProp<ViewStyle>
}) {
  return (
    <Pressable
      role="button"
      accessibilityLabel={detail ? `${spoken(label)}, ${spoken(detail)}` : spoken(label)}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button, big && styles.bigButton, { backgroundColor: TONES[tone] }, pressed && styles.pressed, disabled && styles.disabled, style,
      ]}
    >
      <Text style={[styles.buttonText, big && styles.bigButtonText]}>{label}</Text>
      {detail !== undefined && <Text style={styles.buttonDetail}>{detail}</Text>}
    </Pressable>
  )
}

/** A screen reader goes to the title when a new one appears, as it would on a new page. */
export function Title({ children }: { children: string }) {
  const ref = useRef<HostInstance>(null)
  useEffect(() => {
    if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus')
  }, [])
  return <Text ref={ref} role="heading" style={styles.title}>{children}</Text>
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>
}

export function TeamDot({ color }: { color: TeamColor }) {
  return <View style={[styles.dot, { backgroundColor: TEAM_HEX[color] }]} />
}

/** Waiting and failing look the same on every screen. */
export function Waiting({ loaded }: { loaded: NotLoaded }) {
  const { t } = useLocalization()
  if (loaded.status === 'loading') return <Text style={styles.quiet}>{t('common.loading')}</Text>
  return (
    <>
      <Text role="alert" style={styles.quiet}>{t('common.loadFailed')}</Text>
      <Button label={t('common.retry')} onPress={loaded.retry} />
    </>
  )
}

const styles = StyleSheet.create({
  button: { minHeight: TOUCH, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  bigButton: { minHeight: 80 },
  buttonText: { color: COLORS.text, fontSize: 18, fontWeight: '700', textAlign: 'center', alignSelf: 'stretch' },
  bigButtonText: { fontSize: 24 },
  buttonDetail: { color: COLORS.quiet, fontSize: 15, textAlign: 'center', alignSelf: 'stretch', marginTop: 2 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.45 },
  title: { color: COLORS.text, fontSize: 22, fontWeight: '700' },
  card: { backgroundColor: COLORS.card, borderRadius: 16, padding: 14, gap: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  quiet: { color: COLORS.quiet, fontSize: 16 },
})
