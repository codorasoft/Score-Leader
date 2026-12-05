import { View } from 'react-native'
import type { MatchState } from '../../domain/match.ts'
import type { MatchSetup } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { Button, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { PlayerButtons, ProblemAlert, type Problem } from './parts.tsx'
import { styles } from './styles.ts'

/** The assist for a goal: none, or one of the scorer's teammates on the pitch. */
export function Assist({ setup, state, scorerId, scorerName, problem, onNoAssist, onPick, onChangeScorer, onCancel }: {
  setup: MatchSetup
  state: MatchState
  scorerId: string
  scorerName: string
  problem: Problem
  onNoAssist: () => void
  onPick: (assistId: string) => void
  onChangeScorer: () => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="assist">
      <Title>{t('goal.assistFor', { name: scorerName })}</Title>
      <ProblemAlert problem={problem} />
      <Button label={t('goal.noAssist')} tone="go" onPress={onNoAssist} />
      <PlayerButtons setup={setup} state={state} teammatesOf={scorerId} onPick={onPick} />
      <View style={styles.row}>
        <Button style={styles.half} label={t('goal.changeScorer')} onPress={onChangeScorer} />
        <Button style={styles.half} label={t('common.cancel')} onPress={onCancel} />
      </View>
    </Scroll>
  )
}
