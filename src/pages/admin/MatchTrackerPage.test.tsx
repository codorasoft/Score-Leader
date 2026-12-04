import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { vi } from 'vitest'
import { InLeague } from '../../test/league'
import { db, resetDb, rows } from '../../test/fakeSupabase'
import { event, match, player, players, session, team, teamPlayers, teams } from '../../test/fixtures'
import { FEATURES } from '../../lib/features'
import { PRESETS, type MatchFormat } from '../../utils/matchFormat'

vi.mock('../../lib/supabase', async () => (await import('../../test/fakeSupabase')).supabaseModule)

import MatchTrackerPage from './MatchTrackerPage'
import { outbox } from '../../lib/pitchOutbox'

// Session s1 is under way: match 1, Green v Blue with Yellow waiting, not started yet
beforeEach(() => {
  outbox.dismissRejected()
  localStorage.clear()
  resetDb({
    players, teams, team_players: teamPlayers,
    sessions: [{ ...session, status: 'active' }],
    matches: [match('m1')],
    match_events: [],
  })
})

// Match 1 is the page under test; any other match id is where "Continue" leads
function MatchRoute() {
  const { matchId } = useParams()
  return matchId === 'm1' ? <MatchTrackerPage /> : <p>next match {matchId}</p>
}

const renderPage = (features = FEATURES) => render(
  <MemoryRouter initialEntries={['/admin/eagles/sessions/s1/match/m1']}><InLeague features={features}>
    <Routes>
      <Route path="/admin/eagles/sessions/:sessionId/match/:matchId" element={<MatchRoute />} />
      <Route path="/admin/eagles/sessions/:sessionId/awards" element={<p>awards page</p>} />
      <Route path="/admin/eagles/history" element={<p>history page</p>} />
    </Routes>
  </InLeague></MemoryRouter>,
)

const m1 = () => rows('matches').find((m) => m.id === 'm1')!
// Session s1 played in another format; match 1 as given
const seed = (format: MatchFormat, m = match('m1')) => resetDb({
  players, teams, team_players: teamPlayers,
  sessions: [{ ...session, status: 'active', ...format }],
  matches: [m],
  match_events: [],
})
const score = () => screen.getAllByText(/^\d+$/).map((el) => el.textContent)
// A score already on the board when the page opens, with the goals behind it on the timeline
const scored = (teamId: 'tg' | 'tb', goals: number) => {
  const m = rows('matches')[0]
  m[teamId === m.team1_id ? 'team1_score' : 'team2_score'] = goals
  for (let i = 1; i <= goals; i++) {
    rows('match_events').push(event(`seed-${teamId}-${i}`, 'm1', teamId === 'tg' ? 'p2' : 'p4', teamId, 'goal'))
  }
}

it('shows who is playing and who waits, and blocks goals until the clock starts', async () => {
  renderPage()
  expect(await screen.findByText('Green Team')).toBeInTheDocument()
  expect(screen.getByText('Blue Team')).toBeInTheDocument()
  expect(screen.getByText('Next up: Yellow Team')).toBeInTheDocument()
  // The clock state catches up with the loaded match one render later
  await waitFor(() => expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeDisabled())
  expect(screen.getByText('Press Start to record goals and cards')).toBeInTheDocument()
})

it('loads the match, teams, players and the day so far in one request', async () => {
  renderPage()
  expect(await screen.findByText('Green Team')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: '▶ Start' })).toBeInTheDocument())
  expect(db.reads).toBe(1)
})

it('offers a retry when the initial match request fails', async () => {
  const user = userEvent.setup()
  db.errors.sessions = { message: 'connection lost' }
  renderPage()
  expect(await screen.findByText('Could not load. Check your connection.')).toBeInTheDocument()
  delete db.errors.sessions
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Green Team')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
})

it('starts the clock and records a goal with an assist', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: '▶ Start' }))
  await waitFor(() => expect(m1()).toMatchObject({ timer_status: 'running', status: 'active' }))

  await user.click(screen.getByRole('button', { name: '⚽ Goal' }))
  expect(screen.getByRole('heading', { name: 'Who scored?' })).toBeInTheDocument()
  // Only the two playing teams can score
  expect(screen.queryByRole('button', { name: 'Hadi' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Omar' }))
  await user.click(screen.getByRole('button', { name: 'Ali' }))

  await waitFor(() => expect(m1().team1_score).toBe(1))
  const goal = rows('match_events').find((e) => e.event_type === 'goal')!
  expect(goal).toMatchObject({ match_id: 'm1', player_id: 'p2', team_id: 'tg' })
  expect(rows('match_events').find((e) => e.event_type === 'assist')).toMatchObject({ player_id: 'p1', related_event_id: goal.id })
  expect(score().slice(0, 2)).toEqual(['1', '0'])
})

it('keeps goals locked after a refused kickoff and lets the referee retry', async () => {
  const user = userEvent.setup()
  renderPage()
  const start = await screen.findByRole('button', { name: '▶ Start' })
  db.errors.matches = { message: 'Kickoff refused' }
  await user.click(start)
  expect(await screen.findByText(/1 saved change could not be sent/)).toBeInTheDocument()
  expect(m1().timer_status).toBe('stopped')
  expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeDisabled()

  delete db.errors.matches
  await user.click(screen.getByRole('button', { name: '▶ Start' }))
  await waitFor(() => expect(m1().timer_status).toBe('running'))
  expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeEnabled()
})

it('keeps the accepted kickoff running when the server refuses Pause', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: '▶ Start' }))
  await waitFor(() => expect(m1().timer_status).toBe('running'))
  const startedAt = m1().timer_started_at
  db.errors.matches = { message: 'Pause refused' }
  await user.click(screen.getByRole('button', { name: '⏸ Pause' }))
  expect(await screen.findByText(/1 saved change could not be sent/)).toBeInTheDocument()
  expect(m1()).toMatchObject({ timer_status: 'running', timer_started_at: startedAt })
  expect(screen.getByRole('button', { name: '⏸ Pause' })).toBeEnabled()
})

it('restores the stopped clock when a kickoff queued before reopening is refused', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  try {
    const page = renderPage()
    await user.click(await screen.findByRole('button', { name: '▶ Start' }))
    expect(outbox.pending()).toHaveLength(1)
    page.unmount()
    renderPage()
    expect(await screen.findByRole('button', { name: '⏸ Pause' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeEnabled()

    onLine.mockReturnValue(true)
    db.errors.matches = { message: 'Kickoff refused' }
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    expect(await screen.findByText(/1 saved change could not be sent/)).toBeInTheDocument()
    expect(m1().timer_status).toBe('stopped')
    expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '▶ Start' })).toBeEnabled()
  } finally { onLine.mockRestore() }
})

it('keeps what it records for the league on screen and its owner', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  try {
    renderPage()
    await user.click(await screen.findByRole('button', { name: '▶ Start' }))
    await user.click(screen.getByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Sami' }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    const saved = JSON.parse(localStorage.getItem('scoreleader.outbox')!)
    expect(saved).toHaveLength(3)
    for (const op of saved) expect(op).toMatchObject({ owner: 'u1', league: 'L1', about: { match: 'm1', number: 1 } })
    expect(saved.map((op: { about: { names: object } }) => op.about.names)).toEqual([{}, { p3: 'Sami' }, { p3: 'Sami' }])
    onLine.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    await waitFor(() => expect(m1().team2_score).toBe(1))
  } finally { onLine.mockRestore() }
})

it('lists a goal the server refused, takes it off the score and lets the match go on', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  try {
    renderPage()
    await user.click(await screen.findByRole('button', { name: '▶ Start' }))
    await user.click(screen.getByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Sami' }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    expect(score().slice(0, 2)).toEqual(['0', '1'])
    onLine.mockReturnValue(true)
    db.errors.match_events = { message: 'violates foreign key constraint', code: '23503' }
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText(/2 saved changes could not be sent/)).toBeInTheDocument()
    expect(alert.getByRole('listitem')).toHaveTextContent('⚽ Goal — Sami')
    delete db.errors.match_events
    await user.click(screen.getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['0', '0']))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(outbox.refused('u1')).toEqual([])
  } finally { onLine.mockRestore() }
})

it("another account's waiting changes neither show in the match nor stop it from ending", async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const other = { owner: 'someone-else', league: 'L2' }
  await outbox.runOrQueue({ id: 'held', kind: 'update', table: 'matches', match: { id: 'm1' }, values: { team1_score: 9 } }, other)
  onLine.mockRestore()
  seed(PRESETS.quick, match('m1', { team1_score: 2 }))
  rows('match_events').push(event('e1', 'm1', 'p2', 'tg', 'goal'), event('e2', 'm1', 'p2', 'tg', 'goal'))
  const user = userEvent.setup()
  renderPage()
  expect(await screen.findByText(/will be sent when the account that made them signs in here again/)).toBeInTheDocument()
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(score()).not.toContain('9')
  await user.click(screen.getByRole('button', { name: 'End Match' }))
  await waitFor(() => expect(m1().status).toBe('completed'))
  expect(m1().team1_score).toBe(2)
  expect(outbox.pending('someone-else')).toHaveLength(1)
  localStorage.setItem('scoreleader.outbox', '[]')
  outbox.reread()
})

// The app open twice on one phone: what the other one recorded without a signal is waiting here too
it.each([
  ['p2', 'tg', 'team1_score', 'Omar', ['2', '0'], [2, 0], 'tg'],
  ['p3', 'tb', 'team2_score', 'Omar', ['1', '1'], [1, 1], undefined],
] as const)("counts another tab's waiting goal of %s in the score and the result", async (scorer, team, column, here, shown, saved, winner) => {
  seed(PRESETS.quick, match('m1', { status: 'active', timer_status: 'running', timer_started_at: new Date().toISOString() }))
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  try {
    renderPage()
    await screen.findByRole('button', { name: '⏸ Pause' })
    const from = { owner: 'u1', league: 'L1' }
    localStorage.setItem('scoreleader.outbox', JSON.stringify([
      { ...from, id: 'a1', kind: 'insert', table: 'match_events', row: event('other', 'm1', scorer, team, 'goal') },
      { ...from, id: 'a2', kind: 'update', table: 'matches', match: { id: 'm1' }, values: { [column]: 1 }, dependsOn: 'a1' },
    ]))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'scoreleader.outbox' })) })
    expect(score().slice(0, 2)).toEqual(team === 'tg' ? ['1', '0'] : ['0', '1'])
    await user.click(screen.getByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: here }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    expect(score().slice(0, 2)).toEqual(shown)

    onLine.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    const early = screen.queryByRole('button', { name: 'Yes, end it' })
    if (early) await user.click(early)
    await waitFor(() => expect([m1().team1_score, m1().team2_score]).toEqual(saved))
    if (winner) await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', winner_team_id: winner }))
    else expect(m1().winner_team_id ?? null).toBeNull()
  } finally { onLine.mockRestore() }
})

it('undoes the last goal', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: '▶ Start' }))
  await user.click(screen.getByRole('button', { name: '⚽ Goal' }))
  await user.click(screen.getByRole('button', { name: 'Sami' }))
  await user.click(screen.getByRole('button', { name: 'No assist' }))
  await waitFor(() => expect(m1().team2_score).toBe(1))

  await user.click(screen.getByRole('button', { name: /Undo.*Sami/ }))
  await user.click(screen.getByRole('button', { name: 'Yes, undo' }))
  await waitFor(() => expect(m1().team2_score).toBe(0))
  expect(rows('match_events')).toEqual([])
})

it('records an interception for the player who won the ball, and can undo it', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: '▶ Start' }))
  await user.click(screen.getByRole('button', { name: '🛡️ Interception' }))
  expect(screen.getByRole('heading', { name: 'Interception — who won the ball?' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /Zaid/ }))

  await waitFor(() => expect(rows('match_events')).toHaveLength(1))
  expect(rows('match_events')[0]).toMatchObject({ event_type: 'interception', player_id: 'p4', team_id: 'tb' })
  expect(score().slice(0, 2)).toEqual(['0', '0'])

  await user.click(screen.getByRole('button', { name: /Undo.*Zaid/ }))
  await user.click(screen.getByRole('button', { name: 'Yes, undo' }))
  await waitFor(() => expect(rows('match_events')).toEqual([]))
})

it('ending early asks first, then saves the result and sets up the next match', async () => {
  scored('tg', 1)
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'End Match' }))
  expect(screen.getByRole('heading', { name: 'End match early?' })).toBeInTheDocument()
  expect(m1().status).toBe('pending')
  await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

  expect(await screen.findByRole('heading', { name: 'Green Team wins!' })).toBeInTheDocument()
  expect(m1()).toMatchObject({ status: 'completed', winner_team_id: 'tg' })
  // Winner stays on, loser goes off to wait, the waiting team comes on
  const next = rows('matches').find((m) => m.match_number === 2)!
  expect(next).toMatchObject({ session_id: 's1', team1_id: 'tg', team2_id: 'ty', waiting_team_id: 'tb', status: 'pending' })

  await user.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByText(`next match ${next.id}`)).toBeInTheDocument()
})

it('a draw in match 1 goes to penalties', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'End Match' }))
  await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
  expect(await screen.findByRole('heading', { name: 'Penalty Shootout' })).toBeInTheDocument()
  // The shoot-out is period 5, and the match's one period was recorded on the way
  await waitFor(() => expect(m1()).toMatchObject({ period: 5, timer_status: 'stopped' }))
  expect(m1().period_seconds).toHaveLength(1)

  const confirm = screen.getByRole('button', { name: 'Confirm Penalty Result' })
  expect(confirm).toBeDisabled()
  const [, blueUp] = screen.getAllByRole('button', { name: '+' }).slice(0, 2)
  await user.click(blueUp)
  await user.click(confirm)

  await waitFor(() => expect(m1()).toMatchObject({
    status: 'completed', is_draw: true, draw_resolved_by: 'penalties', winner_team_id: 'tb', penalties_team1: 0, penalties_team2: 1,
  }))
  expect(await screen.findByRole('heading', { name: 'Blue Team wins!' })).toBeInTheDocument()
})

it('a refused equalizer cannot put the match into penalties', async () => {
  Object.assign(m1(), { status: 'active', timer_status: 'running' })
  scored('tb', 1)
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  const end = async () => {
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
  }
  try {
    renderPage()
    await user.click(await screen.findByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Omar' }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    expect(score().slice(0, 2)).toEqual(['1', '1'])

    await end()
    expect(await screen.findByText(/saved changes must be sent before this match can end/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Penalty Shootout' })).toBeNull()

    onLine.mockReturnValue(true)
    db.errors.match_events = { message: 'Unknown scorer', code: '23503' }
    await end()
    expect(await screen.findByText(/2 saved changes could not be sent/)).toBeInTheDocument()
    expect(m1()).toMatchObject({ period: 1, team1_score: 0, team2_score: 1 })
    expect(screen.queryByRole('heading', { name: 'Penalty Shootout' })).toBeNull()
    expect(db.rpcs.some((call) => call.fn === 'finish_match')).toBe(false)

    // The refusal also blocked the background reload. Retry from a verified score.
    delete db.errors.match_events
    await end()
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['0', '1']))
    await end()
    expect(await screen.findByRole('heading', { name: 'Blue Team wins!' })).toBeInTheDocument()
    expect(m1()).toMatchObject({ status: 'completed', period: 1, is_draw: false, winner_team_id: 'tb' })
  } finally { onLine.mockRestore() }
})

it('keeps the regulation controls when the server refuses the switch to penalties', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'End Match' }))
  db.errors.matches = { message: 'Period change refused' }
  await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

  expect(await screen.findByText(/1 saved change could not be sent/)).toBeInTheDocument()
  expect(m1().period).toBe(1)
  expect(screen.queryByRole('heading', { name: 'Penalty Shootout' })).toBeNull()
  expect(screen.getByRole('button', { name: 'End Match' })).toBeEnabled()
})

it('allows a settled tie to enter penalties offline and restores regulation if the queued transition is refused', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  const user = userEvent.setup()
  try {
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    expect(await screen.findByRole('heading', { name: 'Penalty Shootout' })).toBeInTheDocument()
    expect(m1().period).toBe(1)
    expect(outbox.pending()).toHaveLength(1)

    onLine.mockReturnValue(true)
    db.errors.matches = { message: 'Period change refused' }
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    expect(await screen.findByText(/1 saved change could not be sent/)).toBeInTheDocument()
    delete db.errors.matches
    await user.click(screen.getByRole('button', { name: 'OK' }))
    expect(await screen.findByRole('button', { name: 'End Match' })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: 'Penalty Shootout' })).toBeNull()
    expect(m1().period).toBe(1)
    expect(outbox.pending()).toEqual([])
  } finally { onLine.mockRestore() }
})

it('a result that cannot be saved says so, and leaves the match and the session as they were', async () => {
  // The goal limit is reached, so End Match ends the match straight away, without asking
  scored('tg', 2)
  db.rpcResults.finish_match = { data: null, error: { message: 'Failed to fetch' } }
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'End Match' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the result')
  expect(screen.queryByRole('heading', { name: 'Green Team wins!' })).toBeNull()
  expect(m1().status).toBe('pending')
  expect(rows('matches')).toHaveLength(1)
  expect(rows('sessions')[0].status).toBe('active')
  expect(screen.getByRole('button', { name: 'End Match' })).toBeEnabled()
})

it("shows a suspended player's name, not their id", async () => {
  Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running' })
  rows('match_events').push(event('red1', 'm1', 'p2', 'tg', 'red_card', {
    suspension_minutes: 2, suspension_started_at: new Date().toISOString(),
  }))
  renderPage()
  const box = (await screen.findByText('Suspended')).parentElement!
  expect(box).toHaveTextContent('Omar')
  expect(box).not.toHaveTextContent('p2')
})

it("does not open another league's match: it goes back to History", async () => {
  rows('sessions')[0].league_id = 'L2'
  renderPage()
  expect(await screen.findByText('history page')).toBeInTheDocument()
})

it('goes back to History for a match that is not in the session', async () => {
  rows('matches')[0].id = 'other'
  renderPage()
  expect(await screen.findByText('history page')).toBeInTheDocument()
})

describe('a second tap while the result is being saved', () => {
  it('End Match sets up only one next match', async () => {
    // The goal limit is reached, so End Match ends the match straight away, without asking
    scored('tg', 2)
    const user = userEvent.setup()
    renderPage()
    const end = await screen.findByRole('button', { name: 'End Match' })
    let answer!: () => void
    db.holds['rpc:finish_match'] = new Promise<void>((r) => { answer = r })
    await user.click(end)
    await user.click(end)
    answer()

    expect(await screen.findByRole('heading', { name: 'Green Team wins!' })).toBeInTheDocument()
    expect(rows('matches').filter((m) => m.match_number === 2)).toHaveLength(1)
  })

  it('Confirm Penalty Result sets up only one next match', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    const confirm = await screen.findByRole('button', { name: 'Confirm Penalty Result' })
    await waitFor(() => expect(m1()).toMatchObject({ period: 5 }))
    await user.click(screen.getAllByRole('button', { name: '+' })[0])
    let answer!: () => void
    db.holds['rpc:finish_match'] = new Promise<void>((r) => { answer = r })
    await user.click(confirm)
    // Disabled while the result is saved
    expect(confirm).toBeDisabled()
    await user.click(confirm)
    answer()

    expect(await screen.findByRole('heading', { name: 'Green Team wins!' })).toBeInTheDocument()
    expect(rows('matches').filter((m) => m.match_number === 2)).toHaveLength(1)
  })
})

// The score is the goals on the timeline. The two are saved by separate requests, so the server can
// accept one and refuse the other; the match screen puts the score right when it loads.
describe('score and timeline out of step', () => {
  it('a goal the server refused is taken off the score', async () => {
    Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running', team1_score: 1 })
    renderPage()
    await waitFor(() => expect(m1().team1_score).toBe(0))
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['0', '0']))
  })

  it('a goal whose score change the server refused is counted', async () => {
    Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running' })
    rows('match_events').push(event('g1', 'm1', 'p4', 'tb', 'goal'), event('a1', 'm1', 'p3', 'tb', 'assist', { related_event_id: 'g1' }))
    renderPage()
    await waitFor(() => expect(m1()).toMatchObject({ team1_score: 0, team2_score: 1 }))
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['0', '1']))
  })

  it('a score that matches its goals is left alone', async () => {
    Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running', team1_score: 1 })
    rows('match_events').push(event('g1', 'm1', 'p2', 'tg', 'goal'))
    renderPage()
    expect(await screen.findByText('Green Team')).toBeInTheDocument()
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['1', '0']))
    expect(db.writes).toEqual([])
  })

  it('a finished match is never changed', async () => {
    Object.assign(rows('matches')[0], { status: 'completed', team1_score: 2, winner_team_id: 'tg' })
    renderPage()
    expect((await screen.findAllByText('Green Team')).length).toBeGreaterThan(0)
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['2', '0']))
    expect(db.writes).toEqual([])
  })

  it('waits while goals recorded without signal are still on this phone', async () => {
    Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running' })
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Omar' }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    // Shown on the phone, nothing on the server yet, and no correction sent
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['1', '0']))
    expect(screen.getByRole('status')).toHaveTextContent('No signal')
    expect(db.writes).toEqual([])

    // Signal returns: the goal and its score are sent, and they agree
    onLine.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    await waitFor(() => expect(m1().team1_score).toBe(1))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(rows('match_events').filter((e) => e.event_type === 'goal')).toHaveLength(1)
    expect(db.writes.filter((w) => w.table === 'matches')).toHaveLength(1)
    onLine.mockRestore()
  })

  it('waits for the last online goal, assist and score before recording the winner', async () => {
    Object.assign(m1(), { status: 'active', timer_status: 'running' })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Omar' }))
    let releaseEvents!: () => void
    let releaseScore!: () => void
    db.holds.match_events = new Promise<void>((r) => { releaseEvents = r })
    db.holds.matches = new Promise<void>((r) => { releaseScore = r })
    try {
      await user.click(screen.getByRole('button', { name: 'Ali' }))
      await user.click(screen.getByRole('button', { name: 'End Match' }))
      await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
      expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeDisabled()
      expect(db.rpcs.some((call) => call.fn === 'finish_match')).toBe(false)

      await act(async () => { releaseEvents() })
      await waitFor(() => expect(rows('match_events').map((e) => e.event_type)).toEqual(['goal', 'assist']))
      expect(m1()).toMatchObject({ status: 'active', team1_score: 0 })
      expect(db.rpcs.some((call) => call.fn === 'finish_match')).toBe(false)

      await act(async () => { releaseScore() })
      expect(await screen.findByRole('heading', { name: 'Green Team wins!' })).toBeInTheDocument()
      expect(m1()).toMatchObject({ status: 'completed', team1_score: 1, winner_team_id: 'tg' })
      expect(db.rpcs.filter((call) => call.fn === 'finish_match')).toHaveLength(1)
    } finally { releaseEvents(); releaseScore() }
  })

  it('ending the match is held back when a saved goal turns out refused, so the result uses the real score', async () => {
    // Match 2: a draw would go to the team that waited, so the winner depends on the true score
    Object.assign(rows('matches')[0], { status: 'active', timer_status: 'running', match_number: 2 })
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '⚽ Goal' }))
    await user.click(screen.getByRole('button', { name: 'Omar' }))
    await user.click(screen.getByRole('button', { name: 'No assist' }))
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['1', '0']))

    // Signal returns, but the server refuses the goal, so its dependent score update is cancelled.
    onLine.mockReturnValue(true)
    db.errors.match_events = { message: 'violates foreign key constraint', code: '23503' }
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

    await waitFor(() => expect(screen.getByText(/2 saved changes could not be sent/)).toBeInTheDocument())
    expect(m1()).toMatchObject({ status: 'active', winner_team_id: null })
    expect(db.writes.filter((w) => w.table === 'matches')).toEqual([])
    expect(rows('matches')).toHaveLength(1)

    // The screen could not reload either (the server is still failing); another tap still does not
    // end the match from the wrong score, it reloads and corrects it
    db.errors = {}
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await waitFor(() => expect(score().slice(0, 2)).toEqual(['0', '0']))
    expect(m1()).toMatchObject({ status: 'active', team1_score: 0, winner_team_id: null })

    // Ended from the real score: level in match 2, so the team that came on (Blue) wins, not Green
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    expect(await screen.findByRole('heading', { name: 'Blue Team wins!' })).toBeInTheDocument()
    expect(m1()).toMatchObject({ status: 'completed', team1_score: 0, team2_score: 0, winner_team_id: 'tb' })
    onLine.mockRestore()
  })
})

it('hides card and swap buttons when those features are off', async () => {
  renderPage(FEATURES.filter((f) => f !== 'cards' && f !== 'swaps'))
  expect(await screen.findByRole('button', { name: '⚽ Goal' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '🟨 Card' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '↔ Swap' })).not.toBeInTheDocument()
})

describe('more or fewer than three teams', () => {
  it('four teams: the winner stays, the first waiting team comes on and the loser joins the queue', async () => {
    rows('teams').push(team('to', 's1', 'orange'))
    rows('players').push(player('p8', 'Rami', 'MID', 3), player('p9', 'Tariq', 'ATT', 3))
    rows('team_players').push({ league_id: 'L1', team_id: 'to', player_id: 'p8' }, { league_id: 'L1', team_id: 'to', player_id: 'p9' })
    Object.assign(rows('sessions')[0], { team_count: 4 })
    Object.assign(rows('matches')[0], { queue: ['ty', 'to'], waiting_team_id: 'ty' })
    scored('tg', 1)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('Next up: Yellow Team, then Orange Team')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

    expect(await screen.findByRole('heading', { name: 'Green Team wins!' })).toBeInTheDocument()
    expect(screen.getByText('Next up: Orange Team, then Blue Team')).toBeInTheDocument()
    const next = rows('matches').find((m) => m.match_number === 2)!
    expect(next).toMatchObject({ team1_id: 'tg', team2_id: 'ty', queue: ['to', 'tb'], waiting_team_id: 'to' })
    expect(next).toMatchObject({ period: 1 })
  })

  it('two teams: the same two play again and nobody is shown waiting', async () => {
    rows('teams').splice(2, 1)
    rows('team_players').splice(4, 2)
    Object.assign(rows('sessions')[0], { team_count: 2 })
    Object.assign(rows('matches')[0], { match_number: 2, queue: [], waiting_team_id: null })
    scored('tb', 1)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    expect(screen.queryByText(/Next up/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

    expect(await screen.findByRole('heading', { name: 'Blue Team wins!' })).toBeInTheDocument()
    expect(screen.queryByText(/Next up/)).not.toBeInTheDocument()
    expect(rows('matches').find((m) => m.match_number === 3)).toMatchObject({ team1_id: 'tb', team2_id: 'tg', queue: [], waiting_team_id: null })
  })
})

describe('periods', () => {
  it('a single-period session still shows End Match, never End 1st half', async () => {
    renderPage()
    await screen.findByText('Green Team')
    expect(screen.getByRole('button', { name: 'End Match' })).toBeInTheDocument()
    expect(screen.queryByText(/half/)).toBeNull()
  })

  it('halves: End 1st half freezes the clock, shows the break, Start 2nd half resumes at 00:00', async () => {
    seed(PRESETS.halves)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '▶ Start' }))
    // Time is not up yet, so ending the half asks first
    await user.click(screen.getByRole('button', { name: 'End 1st half' }))
    expect(screen.getByRole('heading', { name: 'End the 1st half early?' })).toBeInTheDocument()
    expect(screen.getByText("Its time hasn't run out yet.")).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'End match early?' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    expect(await screen.findByText('1st half finished')).toBeInTheDocument()
    expect(m1()).toMatchObject({ status: 'active', timer_status: 'stopped', period_seconds: [expect.any(Number)] })
    // The ended half's clock cannot be restarted
    expect(screen.queryByRole('button', { name: '▶ Start' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Start 2nd half' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 2, timer_status: 'running', timer_elapsed_seconds: 0 }))
    expect(await screen.findByText('2nd half')).toBeInTheDocument()
    expect(m1().period_seconds).toHaveLength(1)
  })

  it('shows the break at once while End 1st half is still being saved, so the ended half cannot be restarted', async () => {
    seed(PRESETS.halves)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: '▶ Start' }))
    await waitFor(() => expect(m1()).toMatchObject({ timer_status: 'running' }))
    await user.click(screen.getByRole('button', { name: 'End 1st half' }))
    let answer!: () => void
    db.holds.matches = new Promise<void>((r) => { answer = r })
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    // The write is still in flight
    expect(m1().timer_status).toBe('running')
    expect(screen.queryByRole('button', { name: '▶ Start' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'End 1st half' })).toBeNull()
    expect(screen.getByText('1st half finished')).toBeInTheDocument()

    // Starting the 2nd half shows it at once too
    await user.click(screen.getByRole('button', { name: 'Start 2nd half' }))
    expect(screen.getByText('2nd half')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'End 1st half' })).toBeNull()
    expect(screen.getByRole('button', { name: 'End 2nd half' })).toBeInTheDocument()

    answer()
    await waitFor(() => expect(m1()).toMatchObject({ period: 2, timer_status: 'running' }))
    expect(m1().period_seconds).toHaveLength(1)
  })

  it('reloading between periods shows the break screen, not a fresh start', async () => {
    seed(PRESETS.halves, match('m1', { period: 1, period_seconds: [600], timer_status: 'stopped', timer_elapsed_seconds: 600, status: 'active' }))
    renderPage()
    expect(await screen.findByRole('button', { name: 'Start 2nd half' })).toBeInTheDocument()
    expect(screen.getByText('1st half finished')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '▶ Start' })).toBeNull()
  })

  it('knockout: level after 2nd half offers extra time; level after ET2 goes to penalties and saves the score', async () => {
    seed(PRESETS.knockout, match('m1', { period: 2, period_seconds: [600, 600], timer_status: 'stopped', timer_elapsed_seconds: 600, status: 'active' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Start Extra time 1' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 3, timer_status: 'running' }))
    await user.click(await screen.findByRole('button', { name: 'End Extra time 1' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await user.click(await screen.findByRole('button', { name: 'Start Extra time 2' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 4, timer_status: 'running' }))
    await user.click(await screen.findByRole('button', { name: 'End Extra time 2' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))

    await user.click(await screen.findByRole('button', { name: 'Go to penalties' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 5, timer_status: 'stopped' }))
    expect(await screen.findByRole('heading', { name: 'Penalty Shootout' })).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: '+' })[0])
    await user.click(screen.getByRole('button', { name: 'Confirm Penalty Result' }))

    await waitFor(() => expect(m1()).toMatchObject({
      status: 'completed', draw_resolved_by: 'penalties', winner_team_id: 'tg', penalties_team1: 1, penalties_team2: 0,
    }))
    // Each period was recorded once
    expect(m1().period_seconds).toHaveLength(4)
  })

  it('knockout: reloading during the shoot-out comes back to the shoot-out', async () => {
    seed(PRESETS.knockout, match('m1', { period: 5, period_seconds: [600, 600, 300, 300], timer_status: 'stopped', status: 'active' }))
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Penalty Shootout' })).toBeInTheDocument()
  })

  it('a finished match that went to penalties does not reopen the shoot-out', async () => {
    seed(PRESETS.quick, match('m1', {
      period: 5, period_seconds: [420], status: 'completed', is_draw: true, draw_resolved_by: 'penalties',
      winner_team_id: 'tb', penalties_team1: 3, penalties_team2: 4,
    }))
    renderPage()
    // Green Team also appears in the day's standings once a match is finished
    await screen.findAllByText('Green Team')
    expect(screen.queryByRole('heading', { name: 'Penalty Shootout' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Confirm Penalty Result' })).toBeNull()
    // Nor can it be ended or restarted again
    expect(screen.queryByRole('button', { name: 'End Match' })).toBeNull()
    expect(screen.queryByRole('button', { name: '▶ Start' })).toBeNull()
  })

  it('halves with 2 teams: a level match ends as a draw and the same two play again', async () => {
    seed(PRESETS.halves, match('m1', { period: 2, period_seconds: [600, 600], timer_status: 'stopped', status: 'active', queue: [], waiting_team_id: null }))
    Object.assign(rows('sessions')[0], { team_count: 2 })
    rows('teams').splice(2)
    rows('team_players').splice(4)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Draw — end match' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: true, winner_team_id: null, draw_resolved_by: null }))
    expect(rows('matches').find((m) => m.match_number === 2))
      .toMatchObject({ team1_id: 'tg', team2_id: 'tb', period: 1, queue: [] })
    // The result dialog shows the draw and who plays next; Continue goes to that match
    expect(await screen.findByRole('dialog')).toHaveTextContent('Next: Green Team vs Blue Team')
    expect(screen.getByRole('heading', { name: "It's a draw" })).toBeInTheDocument()
    expect(screen.queryByText(/both teams go off/)).not.toBeInTheDocument()
    const next = rows('matches').find((m) => m.match_number === 2)!
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(`next match ${next.id}`)).toBeInTheDocument()
  })

  it('halves with 3 teams: after a draw the waiting team comes on against team1, and team2 waits', async () => {
    seed(PRESETS.halves, match('m1', { period: 2, period_seconds: [600, 600], timer_status: 'stopped', status: 'active' }))
    scored('tg', 1)
    scored('tb', 1)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Draw — end match' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: true, winner_team_id: null, draw_resolved_by: null }))
    expect(rows('matches').find((m) => m.match_number === 2))
      .toMatchObject({ team1_id: 'ty', team2_id: 'tg', queue: ['tb'], waiting_team_id: 'tb', period: 1, status: 'pending' })
    expect(await screen.findByRole('dialog')).toHaveTextContent('Next: Yellow Team vs Green Team')
  })

  it('halves played with the stay rule: a level match 2 goes to the team that came on', async () => {
    seed({ ...PRESETS.halves, draw_rule: 'stay' }, match('m1', { match_number: 2, period: 2, period_seconds: [600, 600], timer_status: 'stopped', status: 'active' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: true, draw_resolved_by: 'late_team', winner_team_id: 'tb' }))
  })

  it('knockout: a leader after extra time ends the match as extra_time', async () => {
    seed(PRESETS.knockout, match('m1', { period: 4, period_seconds: [600, 600, 300], timer_status: 'running', status: 'active' }))
    scored('tg', 1)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: false, draw_resolved_by: 'extra_time', winner_team_id: 'tg' }))
    expect(m1().period_seconds).toHaveLength(4)
  })
})

describe('open extra time', () => {
  const open = { ...PRESETS.knockout, extra_time_minutes: 0 }

  it('level after normal time: one stretch of extra time, then penalties when still level', async () => {
    seed(open, match('m1', { period: 2, period_seconds: [600, 600], timer_status: 'stopped', timer_elapsed_seconds: 600, status: 'active' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Start Extra time' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 3, timer_status: 'running' }))
    await user.click(await screen.findByRole('button', { name: 'End Extra time' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    // No second half of extra time
    expect(screen.queryByRole('button', { name: /Start Extra time/ })).toBeNull()
    await user.click(await screen.findByRole('button', { name: 'Go to penalties' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 5, timer_status: 'stopped' }))
    expect(m1().period_seconds).toHaveLength(3)
  })

  it('the clock keeps counting up, with no time-up message, however long it runs', async () => {
    seed(open, match('m1', { period: 3, period_seconds: [600, 600], timer_status: 'paused', timer_elapsed_seconds: 1000, status: 'active' }))
    renderPage()
    expect(await screen.findByText('16:40')).toBeInTheDocument()
    expect(screen.getByText('Extra time')).toBeInTheDocument()
    expect(screen.queryByText(/Time's up/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/\+\d\d:\d\d/)
  })

  it('a leader when the referee ends it wins after extra time', async () => {
    seed(open, match('m1', { period: 3, period_seconds: [600, 600], timer_status: 'running', status: 'active' }))
    scored('tg', 1)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: false, draw_resolved_by: 'extra_time', winner_team_id: 'tg' }))
    expect(m1().period_seconds).toHaveLength(3)
  })

  it('without penalties, still level when it ends: the draw rule settles it', async () => {
    seed({ ...open, penalties: false, draw_rule: 'draw' }, match('m1', { period: 3, period_seconds: [600, 600, 480], timer_status: 'stopped', timer_elapsed_seconds: 480, status: 'active' }))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Draw — end match' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: true, winner_team_id: null }))
  })
})

describe('extra time after a one-period match', () => {
  const quickOpen = { ...PRESETS.quick, extra_time_minutes: 0 }
  const levelAtFullTime = (matchNumber: number) =>
    match('m1', { match_number: matchNumber, period: 1, period_seconds: [420], timer_status: 'stopped', timer_elapsed_seconds: 420, status: 'active' })

  it('match 1, still level when the referee ends open extra time: one press, then a shoot-out', async () => {
    seed(quickOpen, levelAtFullTime(1))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Start Extra time' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 3, timer_status: 'running', period_seconds: [420, 0] }))
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    // Match 1 has no previous winner to send off, so penalties decide it
    await waitFor(() => expect(m1()).toMatchObject({ period: 5, timer_status: 'stopped', status: 'active' }))
    expect(m1().period_seconds).toHaveLength(3)
  })

  it('match 2, still level when the referee ends open extra time: one press, the team that came on wins the draw', async () => {
    seed(quickOpen, levelAtFullTime(2))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Start Extra time' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 3, timer_status: 'running' }))
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: true, draw_resolved_by: 'late_team', winner_team_id: m1().team2_id }))
    expect(m1().period_seconds).toHaveLength(3)
  })

  it('a leader when the referee ends it wins after extra time, with each period recorded once', async () => {
    seed(quickOpen, match('m1', { period: 3, period_seconds: [420, 0], timer_status: 'running', status: 'active' }))
    scored('tg', 1)
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'End Match' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    await waitFor(() => expect(m1()).toMatchObject({ status: 'completed', is_draw: false, draw_resolved_by: 'extra_time', winner_team_id: 'tg' }))
    expect(m1().period_seconds).toHaveLength(3)
  })

  it('fixed extra time after one period: the first half of it ends and the second is offered', async () => {
    seed({ ...PRESETS.quick, extra_time_minutes: 3 }, levelAtFullTime(2))
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Start Extra time 1' }))
    await waitFor(() => expect(m1()).toMatchObject({ period: 3, timer_status: 'running' }))
    await user.click(await screen.findByRole('button', { name: 'End Extra time 1' }))
    await user.click(screen.getByRole('button', { name: 'Yes, end it' }))
    expect(await screen.findByRole('button', { name: 'Start Extra time 2' })).toBeInTheDocument()
    expect(m1().period_seconds).toHaveLength(3)
  })
})

it("keeps the session's table in its own tab, out of the way of the match controls", async () => {
  rows('matches').push(match('m0', { match_number: 0, status: 'completed', team1_score: 1, team2_score: 0, winner_team_id: 'tg' }))
  const user = userEvent.setup()
  renderPage()
  const matchTab = await screen.findByRole('tab', { name: 'Match' })
  expect(matchTab).toHaveAttribute('aria-selected', 'true')
  expect(screen.queryByText('Team standings')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '⚽ Goal' })).toBeVisible()

  await user.click(screen.getByRole('tab', { name: 'Booking so far' }))
  expect(screen.getByText(/team standings/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '⚽ Goal', hidden: true })).not.toBeVisible()
  expect(screen.queryByRole('button', { name: 'End Match' })).not.toBeInTheDocument()

  await user.click(matchTab)
  expect(screen.getByRole('button', { name: 'End Match' })).toBeInTheDocument()
})

it('has no tabs before any match of the session is finished', async () => {
  renderPage()
  await screen.findByRole('button', { name: '⚽ Goal' })
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
})
