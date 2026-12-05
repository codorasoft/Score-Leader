import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { BackHandler, StatusBar, StyleSheet, Text, View } from 'react-native'
import { LocalizationContext, type Localization } from './i18n/context.ts'
import { savedLanguage, translate, type Language } from './i18n/translate.ts'
import type { Account, Settings } from './ports.ts'
import { ListeningBar } from './screens/ListeningBar.tsx'
import { LeaguesScreen, MatchesScreen, SignInScreen } from './screens/ListScreens.tsx'
import { MatchScreen } from './screens/MatchScreen.tsx'
import { openServices, type Services } from './services.ts'
import { Button } from './ui/controls.tsx'
import { Page } from './ui/Page.tsx'
import { COLORS } from './ui/theme.ts'

export function App() {
  const [services] = useState<Services | null>(() => {
    try {
      return openServices()
    } catch (error) {
      console.error('The saved data can not be opened', error)
      return null
    }
  })
  return (
    <>
      <StatusBar barStyle="light-content" />
      {services ? <Main services={services} /> : <CannotOpen />}
    </>
  )
}

/** In both languages: which one was chosen is in the data that can't be opened. */
function CannotOpen() {
  return (
    <Page style={styles.cannotOpen}>
      <Text role="alert" style={styles.text}>{translate('ar', 'app.cannotOpen')}</Text>
      <Text style={styles.text}>{translate('en', 'app.cannotOpen')}</Text>
    </Page>
  )
}

/** The way into the app is one line: account, league, match. Where it is, is how much of that line is filled in. */
interface Place {
  leagueId: string | null
  matchId: string | null
}

const TOP: Place = { leagueId: null, matchId: null }

/** Only a convenience for the next start: a full phone must not keep the referee from opening a match. */
function remember(settings: Settings, values: Record<string, string | null>): void {
  try {
    for (const [key, value] of Object.entries(values)) settings.set(key, value)
  } catch (error) {
    console.warn('Not remembered', error)
  }
}

function Main({ services }: { services: Services }) {
  const { settings, auth } = services
  const [language, setLanguage] = useState<Language>(() => savedLanguage(settings))
  const [account, setAccount] = useState<Account | null>(() => auth.current())
  // Saved, so that an app the phone has killed opens on the match that is being played.
  const [place, setPlace] = useState<Place>(() => ({ leagueId: settings.get('leagueId'), matchId: settings.get('matchId') }))

  const go = (next: Place) => {
    remember(settings, { leagueId: next.leagueId, matchId: next.matchId })
    setPlace(next)
  }
  const canGoBack = account !== null && place.leagueId !== null
  const back = () => go(place.matchId === null ? TOP : { ...place, matchId: null })

  // Registered once, before any screen's own handler: the phone asks the newest one first.
  const phoneBack = useEffectEvent(() => {
    if (canGoBack) back()
    return canGoBack
  })
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => phoneBack())
    return () => subscription.remove()
  }, [])

  const localization = useMemo<Localization>(() => ({
    language,
    t: (key, params) => translate(language, key, params),
    toggle: () => {
      const next = language === 'ar' ? 'en' : 'ar'
      remember(settings, { language: next })
      setLanguage(next)
    },
  }), [language, settings])
  const { t } = localization

  const signedIn = (next: Account) => {
    go(TOP)
    setAccount(next)
  }
  const signOut = () => {
    auth.signOut().then(() => {
      go(TOP)
      setAccount(null)
    }, (error: unknown) => console.error('Not signed out', error))
  }

  const screen = () => {
    const { leagueId, matchId } = place
    if (!account) return <SignInScreen services={services} onSignedIn={signedIn} />
    if (!leagueId) {
      return <LeaguesScreen services={services} account={account} onOpen={({ id }) => go({ leagueId: id, matchId: null })} onSignOut={signOut} />
    }
    if (!matchId) {
      return <MatchesScreen services={services} account={account} leagueId={leagueId} onOpen={(match) => go({ leagueId, matchId: match.matchId })} />
    }
    return <MatchScreen services={services} account={account} leagueId={leagueId} matchId={matchId} />
  }

  return (
    <LocalizationContext value={localization}>
      {/* Everything below follows this direction at once. I18nManager needs a restart, and starts on the wrong side first. */}
      <Page style={{ direction: language === 'ar' ? 'rtl' : 'ltr' }}>
        <View style={styles.header}>
          {canGoBack ? <Button label={t('league.back')} onPress={back} /> : <Text style={styles.appTitle}>{t('app.title')}</Text>}
          <Button label={t('app.language')} onPress={localization.toggle} />
        </View>
        <Text style={styles.demo}>{t('app.demo')}</Text>
        {screen()}
        <ListeningBar listening={services.listening} />
      </Page>
    </LocalizationContext>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 },
  appTitle: { color: COLORS.text, fontSize: 24, fontWeight: '800' },
  demo: { color: COLORS.page, backgroundColor: COLORS.warning, paddingHorizontal: 16, paddingVertical: 4, fontSize: 14, fontWeight: '600' },
  cannotOpen: { paddingHorizontal: 16, gap: 14 },
  text: { color: COLORS.text, fontSize: 18 },
})
