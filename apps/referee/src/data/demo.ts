import type { MatchSetup, Player, TeamColor } from '../domain/types.ts'
import type { Account, AuthGateway, League, LeagueRepository, Settings } from '../ports.ts'

/** Invented people and leagues, built into the app. Two accounts, so that keeping them apart can be tried out. */
export const DEMO_LOGINS: (Account & { email: string })[] = [
  { id: 'demo-account-1', name: 'سامر', email: 'samer@demo.invalid' },
  { id: 'demo-account-2', name: 'Dana', email: 'dana@demo.invalid' },
]

const ACCOUNT_KEY = 'demo.account'

export class DemoAuth implements AuthGateway {
  private readonly settings: Settings

  constructor(settings: Settings) {
    this.settings = settings
  }

  current(): Account | null {
    const id = this.settings.get(ACCOUNT_KEY)
    return DEMO_LOGINS.find((login) => login.id === id) ?? null
  }

  async signIn(email: string, _password: string): Promise<Account> {
    const login = DEMO_LOGINS.find((known) => known.email === email)
    if (!login) throw new Error('No such demo account')
    this.settings.set(ACCOUNT_KEY, login.id)
    return login
  }

  async signOut(): Promise<void> {
    this.settings.set(ACCOUNT_KEY, null)
  }
}

interface DemoLeague extends League {
  ownerId: string
  matches: MatchSetup[]
}

function match(leagueId: string, number: number, sides: [TeamColor, string[]][], periodMinutes: number): MatchSetup {
  const matchId = `${leagueId}-match-${number}`
  const players: Player[] = []
  const lineup: Record<string, string> = {}
  for (const [color, names] of sides) {
    for (const [index, name] of names.entries()) {
      const id = `${matchId}-${color}-${index + 1}`
      players.push({ id, name })
      lineup[id] = `${matchId}-${color}`
    }
  }
  const teams = sides.map(([color]) => ({ id: `${matchId}-${color}`, color }))
  const [team1, team2] = teams
  if (!team1 || !team2) throw new Error('A match needs two teams')
  return {
    matchId, leagueId, number, teams, team1Id: team1.id, team2Id: team2.id, players, lineup, periodMinutes,
    features: { cards: true, swaps: true },
  }
}

// Long names and names in both scripts are here to show what they do to the layout.
const GREEN = ['أحمد', 'خالد', 'عبد الرحمن أبو غزالة', 'يوسف', 'Omar']
const BLUE = ['محمود', 'ليث', 'طارق', 'Christopher Montgomery', 'زيد']
const YELLOW = ['رامي', 'كريم', 'باسل', 'نور', 'وسيم']

const LEAGUES: DemoLeague[] = [
  {
    id: 'demo-thursday', ownerId: 'demo-account-1', name: 'دوري الخميس',
    matches: [
      match('demo-thursday', 1, [['green', GREEN], ['blue', BLUE], ['yellow', YELLOW]], 7),
      match('demo-thursday', 2, [['yellow', YELLOW], ['green', GREEN], ['blue', BLUE]], 7),
    ],
  },
  {
    id: 'demo-friends', ownerId: 'demo-account-1', name: 'Friday Friends',
    matches: [match('demo-friends', 1, [['orange', BLUE], ['purple', GREEN]], 10)],
  },
  {
    id: 'demo-school', ownerId: 'demo-account-2', name: 'دوري المدرسة',
    matches: [match('demo-school', 1, [['white', YELLOW], ['blue', BLUE]], 10)],
  },
]

const owned = (accountId: string) => LEAGUES.filter((league) => league.ownerId === accountId)

export const demoLeagues: LeagueRepository = {
  leagues: async (accountId) => owned(accountId).map(({ id, name }) => ({ id, name })),
  matches: async (accountId, leagueId) => owned(accountId).find(({ id }) => id === leagueId)?.matches ?? [],
}
