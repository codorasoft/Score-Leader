import { Text } from 'react-native'
import type { MatchEvent, MatchState } from '../../domain/match.ts'
import type { MatchRecorder } from '../../domain/recorder.ts'
import type { MatchSetup } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { pluralForm } from '../../i18n/translate.ts'
import { Button, Title } from '../../ui/controls.tsx'
import { Scroll } from '../../ui/Page.tsx'
import type { Listening } from '../../voice/listening.ts'
import { VoicePanel } from '../VoicePanel.tsx'
import { Clock, ProblemAlert, Scoreboard, Suspensions, Timeline, type Problem } from './parts.tsx'
import { describe } from './steps.ts'
import { styles } from './styles.ts'

/** The match itself: score, clock, suspensions, Start or Pause, Goal, Card, Swap, Undo of the last event, the timeline and listening. */
export function MatchView({ setup, state, recorder, problem, saved, last, nameOf, listening, onStart, onPause, onGoal, onCard, onSwap, onUndo, onMeasurements }: {
  setup: MatchSetup
  state: MatchState
  recorder: Pick<MatchRecorder, 'elapsed' | 'now'>
  problem: Problem
  saved: number
  last: MatchEvent | null
  nameOf: (id: string) => string
  listening: Listening
  onStart: () => void
  onPause: () => void
  onGoal: () => void
  onCard: () => void
  onSwap: () => void
  onUndo: (event: MatchEvent) => void
  onMeasurements: () => void
}) {
  const { language, t } = useLocalization()
  const started = state.clock.status !== 'stopped'
  return (
    <Scroll key="match">
      <Title>{t('common.match', { number: setup.number })}</Title>
      <Scoreboard setup={setup} state={state} />
      <Clock recorder={recorder} running={state.clock.status === 'running'} periodSeconds={setup.periodMinutes * 60} />
      {setup.features.cards && <Suspensions setup={setup} state={state} now={recorder.now} nameOf={nameOf} />}
      <ProblemAlert problem={problem} />
      {state.clock.status === 'running'
        ? <Button label={t('match.pause')} tone="pause" onPress={onPause} />
        : <Button label={t('match.start')} tone="go" onPress={onStart} />}
      <Button big label={t('match.goal')} tone="go" disabled={!started} onPress={onGoal} />
      {/* As on the web: only when the league has cards, and like Goal only once the match has started */}
      {setup.features.cards && <Button label={t('match.card')} disabled={!started} onPress={onCard} />}
      {!started && <Text style={styles.hint}>{t('match.startFirst')}</Text>}
      {/* As on the web: only when the league has swaps, and also before Start */}
      {setup.features.swaps && <Button label={t('match.swap')} onPress={onSwap} />}
      {last && <Button label={t('match.undo')} detail={describe(last, t, nameOf)} onPress={() => onUndo(last)} />}
      <Timeline setup={setup} state={state} nameOf={nameOf} />
      {saved > 0 && <Text style={styles.saved}>{t(`saved.${pluralForm(language, saved)}`, { count: saved })}</Text>}
      <VoicePanel listening={listening} onMeasurements={onMeasurements} />
    </Scroll>
  )
}
