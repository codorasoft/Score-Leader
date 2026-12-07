import { useEffect, useState } from 'react'
import { AppState, Text, useWindowDimensions, View } from 'react-native'
import { formatDuration, splitAddedTime } from '../../domain/clock.ts'
import type { MatchState } from '../../domain/match.ts'
import type { MatchRecorder } from '../../domain/recorder.ts'
import { openSuspensions } from '../../domain/suspensions.ts'
import type { MatchSetup, Player, Team } from '../../domain/types.ts'
import { useLocalization } from '../../i18n/context.ts'
import { Button, Card, TeamDot } from '../../ui/controls.tsx'
import { TEAM_HEX } from '../../ui/theme.ts'
import { describe, leftToRight, playerChoices, playing, timelineEntries } from './steps.ts'
import { styles } from './styles.ts'

/** Why the last answer was not saved, or was refused. */
export type Problem = 'match.saveFailed' | 'match.notPossible' | null

export function ProblemAlert({ problem }: { problem: Problem }) {
  const { t } = useLocalization()
  return problem && <Text role="alert" style={styles.problem}>{t(problem)}</Text>
}

export function Scoreboard({ setup, state }: { setup: MatchSetup; state: MatchState }) {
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
export function Clock({ recorder, running, periodSeconds }: {
  recorder: Pick<MatchRecorder, 'elapsed'>
  running: boolean
  periodSeconds: number
}) {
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

/** The players on the pitch, or only those who can have passed the ball to the scorer. */
export function PlayerButtons({ setup, state, teammatesOf, onPick }: {
  setup: MatchSetup
  state: MatchState
  teammatesOf?: string
  onPick: (playerId: string) => void
}) {
  return <TeamChoices choices={playerChoices(setup, state, teammatesOf)} onPick={onPick} />
}

/**
 * One button per player, under his team's colour; side by side, or one team under the other in very large text or when
 * a swap offers more than three teams.
 */
export function TeamChoices({ choices, onPick }: {
  choices: { team: Team; players: Player[] }[]
  onPick: (playerId: string) => void
}) {
  const { t } = useLocalization()
  // Half the width is too little for a name in very large text, and a quarter too little for most names
  const stacked = useWindowDimensions().fontScale > 1.5 || choices.length > 3
  return (
    <View style={stacked ? styles.stack : styles.row}>
      {choices.map(({ team, players }) => (
        <View key={team.id} style={[styles.team, !stacked && styles.half, { borderTopColor: TEAM_HEX[team.color] }]}>
          <View style={styles.teamHeading}>
            <TeamDot color={team.color} />
            <Text style={[styles.teamName, styles.fill]}>{t('common.teamName', { color: t(`common.teamColor.${team.color}`) })}</Text>
          </View>
          {players.map((player) => <Button key={player.id} label={player.name} onPress={() => onPick(player.id)} />)}
        </View>
      ))}
    </View>
  )
}

const COUNTDOWN_MS = 1000

/**
 * The red cards' suspensions: the time left, and "RETURN NOW" once it is over, as the web app's list.
 * Worked out from the cards, never counted here: this only draws it again each second while one is still running.
 */
export function Suspensions({ setup, state, now, nameOf }: {
  setup: MatchSetup
  state: MatchState
  now: () => number
  nameOf: (id: string) => string
}) {
  const { t } = useLocalization()
  const [, redraw] = useState(0)
  const suspensions = openSuspensions(state, now())
  const running = suspensions.some(({ remainingSeconds }) => remainingSeconds > 0)
  useEffect(() => {
    if (!running) return
    const show = () => redraw(now())
    const timer = setInterval(show, COUNTDOWN_MS)
    const subscription = AppState.addEventListener('change', show)
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
  }, [now, running])
  if (suspensions.length === 0) return null
  return (
    <Card>
      <Text role="heading" style={styles.teamName}>{t('match.suspended')}</Text>
      {suspensions.map(({ event, remainingSeconds }) => {
        const team = setup.teams.find(({ id }) => id === event.teamId)
        return (
          <View key={event.commandId} accessible style={styles.event}>
            {team && <TeamDot color={team.color} />}
            <Text style={[styles.text, styles.fill]}>{nameOf(event.payload.playerId)}</Text>
            {remainingSeconds > 0
              ? <Text style={styles.countdown}>{leftToRight(formatDuration(remainingSeconds))}</Text>
              : <Text style={styles.returnNow}>{t('common.returnNow')}</Text>}
          </View>
        )
      })}
    </Card>
  )
}

export function Timeline({ setup, state, nameOf }: { setup: MatchSetup; state: MatchState; nameOf: (id: string) => string }) {
  const { t } = useLocalization()
  const entries = timelineEntries(setup, state)
  return (
    <Card>
      <Text role="heading" style={styles.teamName}>{t('timeline.title')}</Text>
      {entries.length === 0 && <Text style={styles.hint}>{t('timeline.noEvents')}</Text>}
      {entries.map(({ event, time, team, assistId }) => (
        <View key={event.commandId} accessible style={styles.event}>
          <Text style={styles.eventTime}>{time}</Text>
          {team && <TeamDot color={team.color} />}
          <View style={styles.fill}>
            <Text style={styles.text}>{describe(event, t, nameOf)}</Text>
            {assistId && <Text style={styles.hint}>{t('timeline.assist', { name: nameOf(assistId) })}</Text>}
          </View>
        </View>
      ))}
    </Card>
  )
}
