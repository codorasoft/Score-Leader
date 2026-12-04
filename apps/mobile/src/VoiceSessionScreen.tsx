import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, Linking, Platform, Pressable, ScrollView, Share, StatusBar, StyleSheet, Text, View } from 'react-native'
import type { Health, StatsSnapshot } from './diagnostics/captureStats.ts'
import { toDbfs } from './diagnostics/level.ts'
import { clockTime, describeSegment, seconds } from './diagnostics/report.ts'
import { askPermissions, describeMissing, readPermissions, type Permissions } from './permissions.ts'
import { messageOf, type SessionState } from './session/voiceSession.ts'
import { VoiceTest } from './voiceTest.ts'

const REFRESH_MS = 500

export function VoiceSessionScreen() {
  const [test] = useState(() => new VoiceTest())
  const session = useSyncExternalStore(test.session.subscribe, test.session.getState)
  const [permissions, setPermissions] = useState<Permissions | null>(null)
  const [stats, setStats] = useState<StatsSnapshot | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    const refreshPermissions = () => {
      readPermissions().then(
        (next) => {
          // "Blocked" is only learned by asking; a plain check must not turn it back into "askable".
          if (mounted) setPermissions((known) => keepBlocked(known, next))
        },
        (error: unknown) => {
          if (mounted) setNotice(`Could not check the permissions: ${messageOf(error)}`)
        },
      )
    }
    refreshPermissions()
    const subscription = AppState.addEventListener('change', (state) => {
      test.appStateChanged(state)
      if (state === 'active') refreshPermissions()
    })
    // Only for the eyes: nothing is measured here, so nothing is redrawn while the app is out of sight.
    const refresh = setInterval(() => {
      if (AppState.currentState === 'active') setStats(test.snapshot())
    }, REFRESH_MS)
    return () => {
      mounted = false
      subscription.remove()
      clearInterval(refresh)
      // Never record without the screen that says so.
      void test.session.stop('screen closed')
    }
  }, [test])

  const missing = permissions ? describeMissing(permissions) : 'Checking the permissions…'
  const blocked = permissions?.microphone === 'blocked' || permissions?.notifications === 'blocked'
  const running = session.phase !== 'idle'

  const ask = () => {
    askPermissions().then(setPermissions, (error: unknown) =>
      setNotice(`Could not ask for permission: ${messageOf(error)}`),
    )
  }
  const openSettings = () => {
    // Forgotten on purpose: coming back to the app reads them again.
    setPermissions(null)
    Linking.openSettings().catch((error: unknown) => {
      setPermissions(permissions)
      setNotice(`Could not open the settings: ${messageOf(error)}`)
    })
  }
  const start = () => {
    setNotice(null)
    void test.startPressed()
  }
  const share = () => {
    Share.share({ title: 'Voice POC diagnostics', message: test.report() }).catch((error: unknown) =>
      setNotice(`Could not share: ${messageOf(error)}`),
    )
  }

  return (
    <View style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <StatusBanner session={session} stats={stats} />
      <ScrollView contentContainerStyle={styles.content}>
        {(session.problem ?? notice) && <Text style={styles.problem}>{session.problem ?? notice}</Text>}

        {missing && !running && (
          <View style={styles.card}>
            <Text style={styles.text}>{missing}</Text>
            {permissions && (
              <Button
                label={blocked ? 'Open phone settings' : 'Ask for permission'}
                onPress={blocked ? openSettings : ask}
              />
            )}
          </View>
        )}

        {running ? (
          <Button
            label={session.phase === 'stopping' ? 'Stopping…' : 'Stop'}
            tone="stop"
            disabled={session.phase === 'stopping'}
            onPress={() => test.stopPressed()}
          />
        ) : (
          <Button label="Start" disabled={missing !== null} onPress={start} />
        )}

        {test.previousWasCutShort && !stats && (
          <Text style={styles.problem}>
            The last session ended without Stop: the phone or somebody closed the app. Its numbers up to then were saved. Press
            Share now; a new session overwrites them.
          </Text>
        )}
        {stats && <Numbers stats={stats} />}
        <Button label="Share diagnostics (text only)" tone="quiet" onPress={share} />

        <View style={styles.card}>
          <Text style={styles.heading}>Log, newest first</Text>
          {test.newestLog(25).map((line, index) => (
            <Text key={`${line.wall}-${index}`} style={styles.small}>
              {clockTime(line.wall)} {line.text}
            </Text>
          ))}
        </View>
      </ScrollView>
    </View>
  )
}

const HEALTH_TEXT: Record<Health, string> = {
  waiting: 'waiting for the first audio',
  live: 'audio is arriving',
  silent: 'audio is ALL ZEROS: the system is muting the microphone',
  stalled: 'NO AUDIO is arriving',
  paused: 'paused from the notification, the microphone is still reserved',
}

/** Always on screen, above everything that scrolls. */
function StatusBanner({ session, stats }: { session: SessionState; stats: StatsSnapshot | null }) {
  const recording = session.phase === 'recording'
  const health = recording && stats && !stats.ended ? stats.health : null
  const title = {
    idle: 'Microphone off',
    starting: 'Starting…',
    recording: session.paused ? 'PAUSED' : 'MICROPHONE ON',
    stopping: 'Stopping…',
  }[session.phase]
  const healthy = health === 'live' || health === 'waiting' || health === null
  const background = !recording ? styles.bannerOff : healthy ? styles.bannerOn : styles.bannerWarning
  return (
    <View style={[styles.banner, background]} accessibilityLiveRegion="polite">
      <Text style={styles.title}>{title}</Text>
      {health && <Text style={styles.text}>{HEALTH_TEXT[health]}</Text>}
      {session.interrupted && <Text style={styles.text}>The system reports an interruption.</Text>}
    </View>
  )
}

function Numbers({ stats }: { stats: StatsSnapshot }) {
  const rows: [string, string][] = [
    ['Time (wall clock)', `${stats.wallSeconds.toFixed(0)} s`],
    ['Audio received', `${stats.audioSeconds.toFixed(1)} s`],
    ['Callbacks', String(stats.callbacks)],
    ['Last callback', stats.lastCallbackAgeMs === null ? 'never' : `${seconds(stats.lastCallbackAgeMs)} ago`],
    ['Level, rms / peak', stats.lastLevel ? `${toDbfs(stats.lastLevel.rms)} / ${toDbfs(stats.lastLevel.peak)}` : '-'],
    ['Longest gap', seconds(stats.maxGapMs)],
    ['Gaps over 0.5 s', String(stats.gapsOverThreshold)],
    ['Longest run of zeros', seconds(stats.longestSilenceMs)],
    ['JS timer, longest gap', seconds(stats.maxHeartbeatGapMs)],
  ]
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>{stats.ended ? 'Last session' : 'This session'}</Text>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.row}>
          <Text style={styles.small}>{label}</Text>
          <Text style={styles.value}>{value}</Text>
        </View>
      ))}
      <Text style={styles.heading}>By app state, newest first</Text>
      {stats.segments
        .slice(-6)
        .reverse()
        .map((segment, index) => (
          <Text key={`${segment.startedAtWall}-${index}`} style={styles.small}>
            {clockTime(segment.startedAtWall)} {segment.state}, {seconds(segment.durationMs)}: {describeSegment(segment)}
          </Text>
        ))}
    </View>
  )
}

interface ButtonProps {
  label: string
  onPress: () => void
  disabled?: boolean
  tone?: 'start' | 'stop' | 'quiet'
}

function Button({ label, onPress, disabled = false, tone = 'start' }: ButtonProps) {
  const color = { start: styles.buttonStart, stop: styles.buttonStop, quiet: styles.buttonQuiet }[tone]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, color, disabled && styles.disabled]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  )
}

function keepBlocked(known: Permissions | null, next: Permissions): Permissions {
  const keep = (key: keyof Permissions) =>
    known?.[key] === 'blocked' && next[key] === 'askable' ? 'blocked' : next[key]
  return { microphone: keep('microphone'), notifications: keep('notifications') }
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0b1220' },
  // Android draws the app under the status bar; iOS needs room for the notch.
  banner: {
    paddingTop: (Platform.OS === 'ios' ? 56 : (StatusBar.currentHeight ?? 24)) + 12,
    paddingBottom: 16,
    paddingHorizontal: 16,
    gap: 4,
  },
  bannerOff: { backgroundColor: '#1e293b' },
  bannerOn: { backgroundColor: '#b91c1c' },
  bannerWarning: { backgroundColor: '#b45309' },
  content: { padding: 16, paddingBottom: 64, gap: 12 },
  card: { backgroundColor: '#131c2e', borderRadius: 12, padding: 12, gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  title: { color: '#ffffff', fontSize: 26, fontWeight: '700' },
  heading: { color: '#ffffff', fontSize: 15, fontWeight: '600', marginTop: 4 },
  text: { color: '#ffffff', fontSize: 15 },
  small: { color: '#cbd5e1', fontSize: 13, flexShrink: 1 },
  value: { color: '#ffffff', fontSize: 13, fontVariant: ['tabular-nums'] },
  problem: { color: '#fecaca', fontSize: 15, fontWeight: '600' },
  button: { minHeight: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center', padding: 12 },
  buttonStart: { backgroundColor: '#15803d' },
  buttonStop: { backgroundColor: '#b91c1c' },
  buttonQuiet: { backgroundColor: '#334155' },
  buttonText: { color: '#ffffff', fontSize: 17, fontWeight: '600' },
  disabled: { opacity: 0.45 },
})
