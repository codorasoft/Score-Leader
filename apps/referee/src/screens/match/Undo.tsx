import { Text, View } from 'react-native'
import { useLocalization } from '../../i18n/context.ts'
import { Button, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { ProblemAlert, type Problem } from './parts.tsx'
import { styles } from './styles.ts'

/** Undo of the last event, after a confirmation that says which one. */
export function Undo({ description, problem, onCancel, onConfirm }: {
  description: string
  problem: Problem
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="undo">
      <Title>{t('match.undoTitle')}</Title>
      <ProblemAlert problem={problem} />
      <Text style={styles.text}>{description}</Text>
      <View style={styles.row}>
        <Button style={styles.half} label={t('common.cancel')} onPress={onCancel} />
        <Button style={styles.half} label={t('match.undoConfirm')} tone="danger" onPress={onConfirm} />
      </View>
    </Scroll>
  )
}
