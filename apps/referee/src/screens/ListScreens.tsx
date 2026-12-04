import { useCallback, useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { DEMO_LOGINS } from '../data/demo.ts'
import type { MatchSetup } from '../domain/types.ts'
import { useLocalization } from '../i18n/context.ts'
import type { Account, League } from '../ports.ts'
import type { Services } from '../services.ts'
import { Button, Title, Waiting } from '../ui/controls.tsx'
import { Scroll } from '../ui/Page.tsx'
import { COLORS } from '../ui/theme.ts'
import { useLoad } from '../ui/useLoad.ts'

/** The demo has no passwords, so it asks for none. The real screen gets the web app's two fields. */
export function SignInScreen({ services, onSignedIn }: { services: Services; onSignedIn: (account: Account) => void }) {
  const { t } = useLocalization()
  const [failed, setFailed] = useState(false)
  const signIn = (email: string) => {
    services.auth.signIn(email, '').then(onSignedIn, () => setFailed(true))
  }
  return (
    <Scroll>
      <Title>{t('login.signIn')}</Title>
      <Text style={styles.quiet}>{t('login.demoAccounts')}</Text>
      {DEMO_LOGINS.map((login) => <Button key={login.id} label={login.name} onPress={() => signIn(login.email)} />)}
      {failed && <Text role="alert" style={styles.quiet}>{t('common.loadFailed')}</Text>}
    </Scroll>
  )
}

export function LeaguesScreen({ services, account, onOpen, onSignOut }: {
  services: Services
  account: Account
  onOpen: (league: League) => void
  onSignOut: () => void
}) {
  const { t } = useLocalization()
  const leagues = useLoad(useCallback(() => services.leagues.leagues(account.id), [services, account.id]))
  return (
    <Scroll>
      <Title>{t('leagues.title')}</Title>
      {leagues.status !== 'ready' ? <Waiting loaded={leagues} />
        : leagues.value.length === 0 ? <Text style={styles.quiet}>{t('leagues.none')}</Text>
        : leagues.value.map((league) => <Button key={league.id} label={league.name} onPress={() => onOpen(league)} />)}
      <Button label={t('nav.signOut')} detail={account.name} onPress={onSignOut} style={styles.last} />
    </Scroll>
  )
}

export function MatchesScreen({ services, account, leagueId, onOpen }: {
  services: Services
  account: Account
  leagueId: string
  onOpen: (match: MatchSetup) => void
}) {
  const { t } = useLocalization()
  const matches = useLoad(useCallback(() => services.leagues.matches(account.id, leagueId), [services, account.id, leagueId]))
  const teamName = (match: MatchSetup, id: string) => {
    const team = match.teams.find((one) => one.id === id)
    return team ? t('common.teamName', { color: t(`common.teamColor.${team.color}`) }) : ''
  }
  return (
    <Scroll>
      <Title>{t('matches.title')}</Title>
      {matches.status !== 'ready' ? <Waiting loaded={matches} />
        : matches.value.length === 0 ? <Text style={styles.quiet}>{t('leagueHome.noSessions')}</Text>
        : matches.value.map((match) => (
          <Button
            key={match.matchId}
            label={t('common.match', { number: match.number })}
            detail={`${teamName(match, match.team1Id)} ${t('common.vs')} ${teamName(match, match.team2Id)}`}
            onPress={() => onOpen(match)}
          />
        ))}
    </Scroll>
  )
}

const styles = StyleSheet.create({
  quiet: { color: COLORS.quiet, fontSize: 16 },
  last: { marginTop: 24 },
})
