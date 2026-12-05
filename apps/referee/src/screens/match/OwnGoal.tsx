import { Text, View } from 'react-native'
import type { MatchState } from '../../domain/match.ts'
import type { MatchSetup } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { Button, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { PlayerButtons, ProblemAlert, type Problem } from './parts.tsx'
import { styles } from './styles.ts'

/** Whose own goal: any player of both playing teams. It counts for the other team. */
export function OwnGoal({ setup, state, problem, onPick, onBack, onCancel }: {
  setup: MatchSetup
  state: MatchState
  problem: Problem
  onPick: (playerId: string) => void
  onBack: () => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="ownGoal">
      <Title>{t('goal.whoOwnGoal')}</Title>
      <Text style={styles.hint}>{t('goal.ownGoalHint')}</Text>
      <ProblemAlert problem={problem} />
      <PlayerButtons setup={setup} state={state} onPick={onPick} />
      <View style={styles.row}>
        <Button style={styles.half} label={t('goal.notOwnGoal')} onPress={onBack} />
        <Button style={styles.half} label={t('common.cancel')} onPress={onCancel} />
      </View>
    </Scroll>
  )
}
