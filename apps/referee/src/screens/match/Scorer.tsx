import type { MatchState } from '../../domain/match.ts'
import type { MatchSetup } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { Button, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import { PlayerButtons } from './parts.tsx'
import { canOwnGoal } from './steps.ts'

/** "Who scored?": a player of a playing team, or Own goal when somebody is on the pitch to score it. */
export function Scorer({ setup, state, onPick, onOwnGoal, onCancel }: {
  setup: MatchSetup
  state: MatchState
  onPick: (scorerId: string) => void
  onOwnGoal: () => void
  onCancel: () => void
}) {
  const { t } = useLocalization()
  return (
    <Scroll key="scorer">
      <Title>{t('goal.whoScored')}</Title>
      <PlayerButtons setup={setup} state={state} onPick={onPick} />
      {canOwnGoal(setup, state) && <Button label={t('goal.ownGoal')} onPress={onOwnGoal} />}
      <Button label={t('common.cancel')} onPress={onCancel} />
    </Scroll>
  )
}
