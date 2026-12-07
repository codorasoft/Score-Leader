import { Text, View } from 'react-native'
import type { Player, Team } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { Button, TeamDot, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { ProblemAlert, TeamChoices, type Problem } from './parts.tsx'
import { styles } from './styles.ts'

/**
 * A swap in two questions, as the web app's swap dialog: the first player from any team of the booking, then one of another team.
 * `first` is the player chosen in the first question, with his team; without it this is the first question.
 */
export function Swap({ choices, first, problem, onPick, onBack, onCancel }: {
  choices: { team: Team; players: Player[] }[]
  first?: { player: Player; team: Team }
  problem: Problem
  onPick: (playerId: string) => void
  onBack: () => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key={first ? 'swapWith' : 'swap'}>
      <Title>{t('swap.title')}</Title>
      <Text style={styles.hint}>{t(first ? 'swap.selectSecond' : 'swap.selectFirst')}</Text>
      {first && (
        <View style={styles.teamHeading}>
          <TeamDot color={first.team.color} />
          <Text style={[styles.text, styles.fill]}>{first.player.name}</Text>
        </View>
      )}
      <ProblemAlert problem={problem} />
      <TeamChoices choices={choices} onPick={onPick} />
      {first
        ? (
          <View style={styles.row}>
            <Button style={styles.half} label={t('league.back')} onPress={onBack} />
            <Button style={styles.half} label={t('common.cancel')} onPress={onCancel} />
          </View>
        )
        : <Button label={t('common.cancel')} onPress={onCancel} />}
    </Scroll>
  )
}
