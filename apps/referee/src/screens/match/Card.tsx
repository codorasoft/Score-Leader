import { Text, View } from 'react-native'
import type { MatchState } from '../../domain/match.ts'
import type { MatchSetup, Team } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { pluralForm } from '../../i18n/translate.ts'
import { Button, TeamDot, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { PlayerButtons, ProblemAlert, type Problem } from './parts.tsx'
import { styles } from './styles.ts'

/** A card in up to three questions, as the web app's card dialog: whose, which colour, and for red the minutes. */
export function CardWho({ setup, state, onPick, onCancel }: {
  setup: MatchSetup
  state: MatchState
  onPick: (playerId: string) => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="cardWho">
      <Title>{t('card.who')}</Title>
      <PlayerButtons setup={setup} state={state} onPick={onPick} />
      <Button label={t('common.cancel')} onPress={onCancel} />
    </Scroll>
  )
}

/** Yellow is recorded at once, as on the web; red asks for the minutes. */
export function CardType({ name, team, problem, onYellow, onRed, onBack, onCancel }: {
  name: string
  team: Team | undefined
  problem: Problem
  onYellow: () => void
  onRed: () => void
  onBack: () => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="cardType">
      <Title>{t('card.type')}</Title>
      <Chosen name={name} team={team} />
      <ProblemAlert problem={problem} />
      <View style={styles.row}>
        <Button big style={styles.half} tone="pause" label={`🟨 ${t('card.yellow')}`} onPress={onYellow} />
        <Button big style={styles.half} tone="danger" label={`🟥 ${t('card.red')}`} onPress={onRed} />
      </View>
      <BackOrCancel onBack={onBack} onCancel={onCancel} />
    </Scroll>
  )
}

export function CardMinutes({ name, team, problem, onPick, onBack, onCancel }: {
  name: string
  team: Team | undefined
  problem: Problem
  onPick: (minutes: 2 | 3) => void
  onBack: () => void
  onCancel: () => void
}) {
  const { t, language } = useLocalization()
  return (
    <Scroll key="cardMinutes">
      <Title>{t('card.suspension')}</Title>
      <Chosen name={name} team={team} />
      <Text style={styles.hint}>{t('card.suspensionLabel')}</Text>
      <ProblemAlert problem={problem} />
      <View style={styles.row}>
        {([2, 3] as const).map((minutes) => (
          <Button key={minutes} big style={styles.half} tone="danger" label={t(`card.min.${pluralForm(language, minutes)}`, { count: minutes })} onPress={() => onPick(minutes)} />
        ))}
      </View>
      <BackOrCancel onBack={onBack} onCancel={onCancel} />
    </Scroll>
  )
}

/** The player the card is for, with his team's colour. */
function Chosen({ name, team }: { name: string; team: Team | undefined }) {
  return (
    <View style={styles.teamHeading}>
      {team && <TeamDot color={team.color} />}
      <Text style={[styles.text, styles.fill]}>{name}</Text>
    </View>
  )
}

function BackOrCancel({ onBack, onCancel }: { onBack: () => void; onCancel: () => void }) {
  const { t } = useLocalization()
  return (
    <View style={styles.row}>
      <Button style={styles.half} label={t('league.back')} onPress={onBack} />
      <Button style={styles.half} label={t('common.cancel')} onPress={onCancel} />
    </View>
  )
}
