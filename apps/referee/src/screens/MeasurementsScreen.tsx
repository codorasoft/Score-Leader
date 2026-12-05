import { useState } from 'react'
import { Share, StyleSheet, Text } from 'react-native'
import { useLocalization } from '../i18n/context.ts'
import { Button, Title } from '../ui/controls.tsx'
import { Scroll } from '../ui/Page.tsx'
import { COLORS } from '../ui/theme.ts'
import type { Listening } from '../voice/listening.ts'

/** What was measured until this screen was opened. The numbers are English in both languages: whoever compares runs reads one format. */
export function MeasurementsScreen({ listening, onClose }: { listening: Listening; onClose: () => void }) {
  const { t } = useLocalization()
  const [report] = useState(() => listening.report())
  const share = () => {
    Share.share({ title: t('measurements.title'), message: report }).catch((error: unknown) => console.warn('Not shared', error))
  }
  return (
    <Scroll>
      <Title>{t('measurements.title')}</Title>
      <Text style={styles.explain}>{t('measurements.explain')}</Text>
      {listening.previousWasCutShort && <Text style={styles.explain}>{t('measurements.cutShort')}</Text>}
      <Button label={t('measurements.share')} tone="go" onPress={share} />
      <Button label={t('league.back')} onPress={onClose} />
      <Text style={styles.report}>{report}</Text>
    </Scroll>
  )
}

const styles = StyleSheet.create({
  explain: { color: COLORS.quiet, fontSize: 15 },
  report: { color: COLORS.quiet, fontSize: 12, direction: 'ltr', writingDirection: 'ltr', textAlign: 'left' },
})
