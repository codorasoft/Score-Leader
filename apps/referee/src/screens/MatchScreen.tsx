import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { BackHandler } from 'react-native'
import { cardAction, goalAction, ownGoalAction, swapAction } from '../domain/actions.ts'
import { lastUndoable } from '../domain/match.ts'
import type { MatchRecorder } from '../domain/recorder.ts'
import type { Action, MatchSetup, Moment } from '../domain/types.ts'
import { useLocalization } from '../i18n/context.ts'
import type { Account } from '../ports.ts'
import type { Services } from '../services.ts'
import { Waiting } from '../ui/controls.tsx'
import { Scroll } from '../ui/Page.tsx'
import { useLoad } from '../ui/useLoad.ts'
import type { Listening } from '../voice/listening.ts'
import { Assist } from './match/Assist.tsx'
import { CardMinutes, CardType, CardWho } from './match/Card.tsx'
import { MatchView } from './match/MatchView.tsx'
import { OwnGoal } from './match/OwnGoal.tsx'
import type { Problem } from './match/parts.tsx'
import { Scorer } from './match/Scorer.tsx'
import { backFrom, describe, MATCH, nameFinder, swapChoices, type Step } from './match/steps.ts'
import { Swap } from './match/Swap.tsx'
import { Undo } from './match/Undo.tsx'
import { MeasurementsScreen } from './MeasurementsScreen.tsx'

export function MatchScreen({ services, account, leagueId, matchId }: {
  services: Services
  account: Account
  leagueId: string
  matchId: string
}) {
  const loaded = useLoad(useCallback(async () => {
    const setup = (await services.leagues.matches(account.id, leagueId)).find((match) => match.matchId === matchId)
    if (!setup) throw new Error('No such match')
    return { setup, recorder: services.openMatch(account.id, setup) }
  }, [services, account.id, leagueId, matchId]))
  const { listening } = services
  // Listening belongs to the open match, and ends with it
  useEffect(() => () => void listening.session.stop('match closed'), [listening])
  if (loaded.status !== 'ready') return <Scroll><Waiting loaded={loaded} /></Scroll>
  const { setup, recorder } = loaded.value
  return <OpenMatch setup={setup} recorder={recorder} listening={listening} savedCount={() => services.log.waiting(account.id).length} />
}

/** The open match: which question is on the screen, and what an answer records. Each question is a component in ./match. */
function OpenMatch({ setup, recorder, listening, savedCount }: {
  setup: MatchSetup
  recorder: MatchRecorder
  listening: Listening
  savedCount: () => number
}) {
  const { t } = useLocalization()
  const state = useSyncExternalStore(recorder.subscribe, recorder.getState)
  const [step, setStep] = useState<Step>(MATCH)
  const [problem, setProblem] = useState<Problem>(null)

  // The phone's Back goes one question back before it leaves the match.
  useEffect(() => {
    if (step.kind === 'match') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setStep(backFrom(step))
      return true
    })
    return () => subscription.remove()
  }, [step])

  const record = (action: Action, moment?: Moment) => {
    try {
      setProblem(recorder.record(action, moment) ? 'match.notPossible' : null)
      setStep(MATCH)
    } catch {
      // Nothing was saved. The question stays open, and answering it again is the same command.
      setProblem('match.saveFailed')
    }
  }

  const recordGoal = (moment: Moment, playerId: string, assistId?: string) => {
    const action = goalAction(state, playerId, assistId)
    if (action) record(action, moment)
  }

  const recordOwnGoal = (moment: Moment, playerId: string) => {
    const action = ownGoalAction(state, playerId)
    if (action) record(action, moment)
  }

  const recordCard = (moment: Moment, playerId: string, card: 'yellow' | 'red', minutes?: 2 | 3) => {
    // The card keeps the moment of the tap on Card; a red card's suspension starts now, at the confirm, as on the web.
    const action = cardAction(state, playerId, card, minutes, card === 'red' ? new Date(recorder.now()).toISOString() : undefined)
    if (action) record(action, moment)
  }

  const recordSwap = (moment: Moment, firstId: string, secondId: string) => {
    const action = swapAction(state, firstId, secondId)
    if (action) record(action, moment)
  }

  const nameOf = nameFinder(setup)
  const teamOf = (playerId: string) => setup.teams.find(({ id }) => id === state.lineup[playerId])
  const toMatch = () => setStep(MATCH)

  switch (step.kind) {
    case 'match':
      return (
        <MatchView
          setup={setup}
          state={state}
          recorder={recorder}
          problem={problem}
          saved={savedCount()}
          last={lastUndoable(state)}
          nameOf={nameOf}
          listening={listening}
          onStart={() => record({ type: 'clock_start', payload: {} })}
          onPause={() => record({ type: 'clock_pause', payload: {} })}
          onGoal={() => setStep({ kind: 'scorer', moment: recorder.moment() })}
          onCard={() => setStep({ kind: 'cardWho', moment: recorder.moment() })}
          onSwap={() => setStep({ kind: 'swap', moment: recorder.moment() })}
          onUndo={(event) => setStep({ kind: 'undo', event })}
          onMeasurements={() => setStep({ kind: 'measurements' })}
        />
      )
    case 'scorer':
      return (
        <Scorer
          setup={setup}
          state={state}
          onPick={(scorerId) => setStep({ kind: 'assist', moment: step.moment, scorerId })}
          onOwnGoal={() => setStep({ kind: 'ownGoal', moment: step.moment })}
          onCancel={toMatch}
        />
      )
    case 'ownGoal':
      return (
        <OwnGoal
          setup={setup}
          state={state}
          problem={problem}
          onPick={(playerId) => recordOwnGoal(step.moment, playerId)}
          onBack={() => setStep({ kind: 'scorer', moment: step.moment })}
          onCancel={toMatch}
        />
      )
    case 'assist':
      return (
        <Assist
          setup={setup}
          state={state}
          scorerId={step.scorerId}
          scorerName={nameOf(step.scorerId)}
          problem={problem}
          onNoAssist={() => recordGoal(step.moment, step.scorerId)}
          onPick={(assistId) => recordGoal(step.moment, step.scorerId, assistId)}
          onChangeScorer={() => setStep({ kind: 'scorer', moment: step.moment })}
          onCancel={toMatch}
        />
      )
    case 'undo':
      return (
        <Undo
          description={describe(step.event, t, nameOf)}
          problem={problem}
          onCancel={toMatch}
          onConfirm={() => record({ type: 'undo', payload: { target: step.event.commandId } })}
        />
      )
    case 'cardWho':
      return (
        <CardWho
          setup={setup}
          state={state}
          onPick={(playerId) => setStep({ kind: 'cardType', moment: step.moment, playerId })}
          onCancel={toMatch}
        />
      )
    case 'cardType':
      return (
        <CardType
          name={nameOf(step.playerId)}
          team={teamOf(step.playerId)}
          problem={problem}
          onYellow={() => recordCard(step.moment, step.playerId, 'yellow')}
          onRed={() => setStep({ kind: 'cardMinutes', moment: step.moment, playerId: step.playerId })}
          onBack={() => setStep({ kind: 'cardWho', moment: step.moment })}
          onCancel={toMatch}
        />
      )
    case 'cardMinutes':
      return (
        <CardMinutes
          name={nameOf(step.playerId)}
          team={teamOf(step.playerId)}
          problem={problem}
          onPick={(minutes) => recordCard(step.moment, step.playerId, 'red', minutes)}
          onBack={() => setStep({ kind: 'cardType', moment: step.moment, playerId: step.playerId })}
          onCancel={toMatch}
        />
      )
    case 'swap':
      return (
        <Swap
          choices={swapChoices(setup, state)}
          problem={problem}
          onPick={(firstId) => setStep({ kind: 'swapWith', moment: step.moment, firstId })}
          onBack={toMatch}
          onCancel={toMatch}
        />
      )
    case 'swapWith': {
      const player = setup.players.find(({ id }) => id === step.firstId)
      const team = setup.teams.find(({ id }) => id === state.lineup[step.firstId])
      return (
        <Swap
          choices={swapChoices(setup, state, step.firstId)}
          first={player && team && { player, team }}
          problem={problem}
          onPick={(secondId) => recordSwap(step.moment, step.firstId, secondId)}
          onBack={() => setStep({ kind: 'swap', moment: step.moment })}
          onCancel={toMatch}
        />
      )
    }
    case 'measurements':
      return <MeasurementsScreen listening={listening} onClose={toMatch} />
  }
}
