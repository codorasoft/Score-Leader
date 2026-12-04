import { StyleSheet, Text, View } from 'react-native'
import { useLocalization } from '../i18n/context.ts'
import { Button, Card } from '../ui/controls.tsx'
import { COLORS } from '../ui/theme.ts'

const PHASES = ['ready', 'listening', 'understanding', 'confirm'] as const

/** Only a picture of what is planned (docs/architecture.md). This app has no audio library and no microphone permission. */
export function VoicePanel() {
  const { t } = useLocalization()
  return (
    <Card style={styles.panel}>
      <View style={styles.line}>
        <Text role="heading" style={styles.title}>{t('voice.title')}</Text>
        <Text style={styles.badge}>{t('voice.notConnected')}</Text>
      </View>
      <Button label={t('voice.hold')} disabled onPress={() => {}} />
      <View style={styles.line}>
        {PHASES.map((phase, index) => <Text key={phase} style={styles.phase}>{`${index + 1}. ${t(`voice.phase.${phase}`)}`}</Text>)}
      </View>
      <Text style={styles.explain}>{t('voice.explain')}</Text>
    </Card>
  )
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderStyle: 'dashed', borderColor: COLORS.line },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  title: { color: COLORS.quiet, fontSize: 17, fontWeight: '700' },
  badge: { color: COLORS.page, backgroundColor: COLORS.warning, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, fontSize: 14, fontWeight: '700' },
  phase: { color: COLORS.quiet, fontSize: 15, borderWidth: 1, borderColor: COLORS.line, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  explain: { color: COLORS.quiet, fontSize: 15 },
})
