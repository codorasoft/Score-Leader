import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, BackHandler, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { goalAction, ownGoalAction } from '../domain/actions.ts'
import { formatDuration, splitAddedTime } from '../domain/clock.ts'
import { lastUndoable, type MatchEvent, type MatchState } from '../domain/match.ts'
import type { MatchRecorder } from '../domain/recorder.ts'
import type { Action, MatchSetup, Moment, Team } from '../domain/types.ts'
import { useLocalization } from '../i18n/context.ts'
import { pluralForm, type Translate } from '../i18n/translate.ts'
import type { Account } from '../ports.ts'
import type { Services } from '../services.ts'
import { Button, Card, TeamDot, Title, Waiting } from '../ui/controls.tsx'
import { Scroll } from '../ui/Page.tsx'
import { COLORS, TEAM_HEX } from '../ui/theme.ts'
import { useLoad } from '../ui/useLoad.ts'
import type { Listening } from '../voice/listening.ts'
import { MeasurementsScreen } from './MeasurementsScreen.tsx'
import { VoicePanel } from './VoicePanel.tsx'

/** One thing is asked at a time, on the whole screen: the players fit on a small phone, and there is nothing else to hit by mistake. */
type Step =
  | { kind: 'match' }
  | { kind: 'scorer'; moment: Moment }
  | { kind: 'assist'; moment: Moment; scorerId: string }
  | { kind: 'ownGoal'; moment: Moment }
  | { kind: 'undo'; event: MatchEvent }
  | { kind: 'measurements' }

const MATCH: Step = { kind: 'match' }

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

function OpenMatch({ setup, recorder, listening, savedCount }: {
  setup: MatchSetup
  recorder: MatchRecorder
  listening: Listening
  savedCount: () => number
}) {
  const { language, t } = useLocalization()
  const state = useSyncExternalStore(recorder.subscribe, recorder.getState)
  const [step, setStep] = useState<Step>(MATCH)
  const [problem, setProblem] = useState<'match.saveFailed' | 'match.notPossible' | null>(null)

  // The phone's Back goes one question back before it leaves the match.
  useEffect(() => {
    if (step.kind === 'match') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setStep(step.kind === 'assist' || step.kind === 'ownGoal' ? { kind: 'scorer', moment: step.moment } : MATCH)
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

  const started = state.clock.status !== 'stopped'
  const last = lastUndoable(state)
  const nameOf = (id: string) => setup.players.find((player) => player.id === id)?.name ?? '?'
  const saved = savedCount()
  // Only when somebody is on the pitch to score it, as in the web app
  const canOwnGoal = playing(setup).some((team) => setup.players.some((player) => state.lineup[player.id] === team.id))

  const alert = problem && <Text role="alert" style={styles.problem}>{t(problem)}</Text>

  switch (step.kind) {
    case 'match':
      return (
        <Scroll key="match">
          <Title>{t('common.match', { number: setup.number })}</Title>
          <Scoreboard setup={setup} state={state} />
          <Clock recorder={recorder} running={state.clock.status === 'running'} periodSeconds={setup.periodMinutes * 60} />
          {alert}
          {state.clock.status === 'running'
            ? <Button label={t('match.pause')} tone="pause" onPress={() => record({ type: 'clock_pause', payload: {} })} />
            : <Button label={t('match.start')} tone="go" onPress={() => record({ type: 'clock_start', payload: {} })} />}
          <Button big label={t('match.goal')} tone="go" disabled={!started} onPress={() => setStep({ kind: 'scorer', moment: recorder.moment() })} />
          {!started && <Text style={styles.hint}>{t('match.startFirst')}</Text>}
          {last && <Button label={t('match.undo')} detail={describe(last, t, nameOf)} onPress={() => setStep({ kind: 'undo', event: last })} />}
          <Timeline setup={setup} state={state} nameOf={nameOf} />
          {saved > 0 && <Text style={styles.saved}>{t(`saved.${pluralForm(language, saved)}`, { count: saved })}</Text>}
          <VoicePanel listening={listening} onMeasurements={() => setStep({ kind: 'measurements' })} />
        </Scroll>
      )
    case 'scorer':
      return (
        <Scroll key="scorer">
          <Title>{t('goal.whoScored')}</Title>
          <PlayerButtons setup={setup} state={state} onPick={(scorerId) => setStep({ kind: 'assist', moment: step.moment, scorerId })} />
          {canOwnGoal && <Button label={t('goal.ownGoal')} onPress={() => setStep({ kind: 'ownGoal', moment: step.moment })} />}
          <Button label={t('common.cancel')} onPress={() => setStep(MATCH)} />
        </Scroll>
      )
    case 'ownGoal':
      return (
        <Scroll key="ownGoal">
          <Title>{t('goal.whoOwnGoal')}</Title>
          <Text style={styles.hint}>{t('goal.ownGoalHint')}</Text>
          {alert}
          <PlayerButtons setup={setup} state={state} onPick={(playerId) => recordOwnGoal(step.moment, playerId)} />
          <View style={styles.row}>
            <Button style={styles.half} label={t('goal.notOwnGoal')} onPress={() => setStep({ kind: 'scorer', moment: step.moment })} />
            <Button style={styles.half} label={t('common.cancel')} onPress={() => setStep(MATCH)} />
          </View>
        </Scroll>
      )
    case 'assist':
      return (
        <Scroll key="assist">
          <Title>{t('goal.assistFor', { name: nameOf(step.scorerId) })}</Title>
          {alert}
          <Button label={t('goal.noAssist')} tone="go" onPress={() => recordGoal(step.moment, step.scorerId)} />
          <PlayerButtons setup={setup} state={state} teammatesOf={step.scorerId} onPick={(assistId) => recordGoal(step.moment, step.scorerId, assistId)} />
          <View style={styles.row}>
            <Button style={styles.half} label={t('goal.changeScorer')} onPress={() => setStep({ kind: 'scorer', moment: step.moment })} />
            <Button style={styles.half} label={t('common.cancel')} onPress={() => setStep(MATCH)} />
          </View>
        </Scroll>
      )
    case 'undo':
      return (
        <Scroll key="undo">
          <Title>{t('match.undoTitle')}</Title>
          {alert}
          <Text style={styles.text}>{describe(step.event, t, nameOf)}</Text>
          <View style={styles.row}>
            <Button style={styles.half} label={t('common.cancel')} onPress={() => setStep(MATCH)} />
            <Button
              style={styles.half}
              label={t('match.undoConfirm')}
              tone="danger"
              onPress={() => record({ type: 'undo', payload: { target: step.event.commandId } })}
            />
          </View>
        </Scroll>
      )
    case 'measurements':
      return <MeasurementsScreen listening={listening} onClose={() => setStep(MATCH)} />
  }
}

function describe(event: MatchEvent, t: Translate, nameOf: (id: string) => string): string {
  if (event.type === 'goal') return t('match.undoGoal', { name: nameOf(event.payload.playerId) })
  if (event.type === 'own_goal') return t('match.undoOwnGoal', { name: nameOf(event.payload.playerId) })
  if (event.type === 'card') return t(event.payload.card === 'red' ? 'match.undoRed' : 'match.undoYellow', { name: nameOf(event.payload.playerId) })
  return t('match.undoSwap', { a: nameOf(event.payload.playerA), b: nameOf(event.payload.playerB) })
}

/** The two teams on the pitch, team 1 first: at the right in Arabic. */
const playing = (setup: MatchSetup): Team[] =>
  [setup.team1Id, setup.team2Id].flatMap((id) => setup.teams.filter((team) => team.id === id))

function Scoreboard({ setup, state }: { setup: MatchSetup; state: MatchState }) {
  const { t } = useLocalization()
  return (
    <View style={styles.row}>
      {playing(setup).map((team) => {
        const name = t('common.teamName', { color: t(`common.teamColor.${team.color}`) })
        const score = state.score[team.id] ?? 0
        return (
          <View
            key={team.id}
            accessible
            accessibilityLabel={t('match.score', { team: name, score })}
            accessibilityLiveRegion="polite"
            style={[styles.side, { borderColor: TEAM_HEX[team.color] }]}
          >
            <Text style={[styles.teamName, styles.centred]}>{name}</Text>
            <Text style={styles.score} maxFontSizeMultiplier={1.3}>{score}</Text>
          </View>
        )
      })}
    </View>
  )
}

const REDRAW_MS = 250

/** Reads the time again and again. Android stops the timer in the background, and nothing is lost by that. */
function Clock({ recorder, running, periodSeconds }: { recorder: MatchRecorder; running: boolean; periodSeconds: number }) {
  const { t } = useLocalization()
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!running) return
    const show = () => redraw(recorder.elapsed())
    const timer = setInterval(show, REDRAW_MS)
    const subscription = AppState.addEventListener('change', show)
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [recorder, running])
  const { regular, added } = splitAddedTime(recorder.elapsed(), periodSeconds)
  const spoken = `${t('match.clock')} ${formatDuration(regular)}`
  return (
    <View accessible role="timer" accessibilityLabel={added > 0 ? `${spoken}, ${t('match.added', { time: formatDuration(added) })}` : spoken}>
      <Text style={styles.clock} maxFontSizeMultiplier={1.3}>{formatDuration(regular)}</Text>
      {/* Always there, so that Goal does not move under the finger when the time is up */}
      <Text style={styles.added} maxFontSizeMultiplier={1.3}>{added > 0 ? leftToRight(`+${formatDuration(added)}`) : ' '}</Text>
    </View>
  )
}

/** A time keeps its order inside Arabic text, with the plus sign in front. */
const leftToRight = (text: string) => `⁦${text}⁩`

/** The players on the pitch, or only those who can have passed the ball to the scorer. */
function PlayerButtons({ setup, state, teammatesOf, onPick }: {
  setup: MatchSetup
  state: MatchState
  teammatesOf?: string
  onPick: (playerId: string) => void
}) {
  const { t } = useLocalization()
  // Half the width is too little for a name in very large text
  const stacked = useWindowDimensions().fontScale > 1.5
  const teams = playing(setup).filter((team) => !teammatesOf || state.lineup[teammatesOf] === team.id)
  return (
    <View style={stacked ? styles.stack : styles.row}>
      {teams.map((team) => (
        <View key={team.id} style={[styles.team, !stacked && styles.half, { borderTopColor: TEAM_HEX[team.color] }]}>
          <View style={styles.teamHeading}>
            <TeamDot color={team.color} />
            <Text style={[styles.teamName, styles.fill]}>{t('common.teamName', { color: t(`common.teamColor.${team.color}`) })}</Text>
          </View>
          {setup.players
            .filter((player) => state.lineup[player.id] === team.id && player.id !== teammatesOf)
            .map((player) => <Button key={player.id} label={player.name} onPress={() => onPick(player.id)} />)}
        </View>
      ))}
    </View>
  )
}

function Timeline({ setup, state, nameOf }: { setup: MatchSetup; state: MatchState; nameOf: (id: string) => string }) {
  const { t } = useLocalization()
  const events = state.events.filter((event) => !event.undone)
  return (
    <Card>
      <Text role="heading" style={styles.teamName}>{t('timeline.title')}</Text>
      {events.length === 0 && <Text style={styles.hint}>{t('timeline.noEvents')}</Text>}
      {events.map((event) => {
        const { regular, added } = splitAddedTime(event.clock.elapsedSeconds, setup.periodMinutes * 60)
        const team = setup.teams.find(({ id }) => id === event.teamId)
        const assistId = event.type === 'goal' ? event.payload.assistId : undefined
        return (
          <View key={event.commandId} accessible style={styles.event}>
            <Text style={styles.eventTime}>{leftToRight(formatDuration(regular) + (added > 0 ? ` +${formatDuration(added)}` : ''))}</Text>
            {team && <TeamDot color={team.color} />}
            <View style={styles.fill}>
              <Text style={styles.text}>{describe(event, t, nameOf)}</Text>
              {assistId && <Text style={styles.hint}>{t('timeline.assist', { name: nameOf(assistId) })}</Text>}
            </View>
          </View>
        )
      })}
    </Card>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  // Not as wide as its text: Android measures some short Arabic words too narrow, and then drops the last one
  centred: { alignSelf: 'stretch', textAlign: 'center' },
  fill: { flex: 1 },
  side: { flex: 1, borderWidth: 2, borderRadius: 16, padding: 8, alignItems: 'center', backgroundColor: COLORS.card },
  teamName: { color: COLORS.quiet, fontSize: 15, fontWeight: '600' },
  score: { color: COLORS.text, fontSize: 48, fontWeight: '800' },
  clock: { color: COLORS.text, fontSize: 60, fontWeight: '800', textAlign: 'center', fontVariant: ['tabular-nums'] },
  added: { color: COLORS.warning, fontSize: 28, fontWeight: '700', textAlign: 'center', fontVariant: ['tabular-nums'] },
  problem: { color: COLORS.text, backgroundColor: COLORS.danger, borderRadius: 12, padding: 12, fontSize: 17, fontWeight: '700' },
  hint: { color: COLORS.quiet, fontSize: 15 },
  text: { color: COLORS.text, fontSize: 17 },
  saved: { color: COLORS.quiet, fontSize: 15 },
  stack: { gap: 12 },
  team: { gap: 8, borderTopWidth: 4, borderRadius: 14, padding: 8, backgroundColor: COLORS.card },
  teamHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  event: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eventTime: { color: COLORS.quiet, fontSize: 15, fontVariant: ['tabular-nums'] },
})
