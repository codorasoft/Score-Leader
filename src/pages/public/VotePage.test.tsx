import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { InLeague } from '../../test/league'
import { db, resetDb, rows } from '../../test/fakeSupabase'
import { players } from '../../test/fixtures'
import { FEATURES } from '../../lib/features'

vi.mock('../../lib/supabase', async () => (await import('../../test/fakeSupabase')).supabaseModule)

import VotePage from './VotePage'

const DEVICE = '0b5e6f1c-2d3a-4b5c-8d7e-9f0a1b2c3d4e'

// This phone has voted (or opened a vote) before: its id is already stored
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('scoreleader.voter', DEVICE)
})

const vote = (status = 'open') => ({ id: 'v1', league_id: 'L1', session_id: 's1', award_type: 'mvp', status, vote_token: 'tok-v', decided_by: 'vote', winner_player_id: null })
const nominations = [{ award_vote_id: 'v1', player_id: 'p2' }, { award_vote_id: 'v1', player_id: 'p5' }]
const casts = () => db.rpcs.filter((c) => c.fn === 'cast_vote')

const renderPage = (features = FEATURES) => render(
  <MemoryRouter initialEntries={['/v/tok-v']}><InLeague features={features}>
    <Routes><Route path="/v/:voteToken" element={<VotePage />} /></Routes>
  </InLeague></MemoryRouter>,
)

it('lets a player pick a nominee and records one vote for this device', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  expect(await screen.findByRole('heading', { name: 'MVP' })).toBeInTheDocument()
  const submit = screen.getByRole('button', { name: 'Submit Vote' })
  expect(submit).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Ali' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Hadi' }))
  await user.click(submit)
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(rows('award_vote_entries')).toEqual([expect.objectContaining({ award_vote_id: 'v1', voter_fingerprint: DEVICE, player_id: 'p5' })])
})

it('sends the link\'s token and this phone\'s id to the vote functions, and writes no table itself', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(db.rpcs).toEqual([
    { fn: 'vote_page', args: { p_token: 'tok-v', p_voter: DEVICE } },
    { fn: 'cast_vote', args: { p_token: 'tok-v', p_voter: DEVICE, p_player: 'p5' } },
  ])
  expect(db.writes).toEqual([])
})

it('lets two phones of the same model both vote', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  // jsdom gives every render the same browser details, like two identical phones
  for (const choice of ['Hadi', 'Omar']) {
    localStorage.clear() // a phone that has never opened a vote
    const { unmount } = renderPage()
    await user.click(await screen.findByRole('button', { name: choice }))
    await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
    expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
    unmount()
  }
  const entries = rows('award_vote_entries')
  expect(entries.map((e) => e.player_id)).toEqual(['p5', 'p2'])
  expect(entries[0].voter_fingerprint).not.toBe(entries[1].voter_fingerprint)
})

it('gives a phone with an old stored id that is not a uuid a new one and still lets it vote', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  localStorage.setItem('scoreleader.voter', 'device-1')
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(String(rows('award_vote_entries')[0]?.voter_fingerprint)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('does not offer a second vote from the same device', async () => {
  resetDb({
    award_votes: [vote()], award_vote_nominations: nominations, players,
    award_vote_entries: [{ id: 'x', award_vote_id: 'v1', voter_fingerprint: DEVICE, player_id: 'p2' }],
  })
  renderPage()
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Submit Vote' })).not.toBeInTheDocument()
})

it('shows a closed vote as closed', async () => {
  resetDb({ award_votes: [vote('closed')], award_vote_nominations: nominations, players })
  renderPage()
  expect(await screen.findByText('This vote is closed.')).toBeInTheDocument()
})

it('treats the vote as closed when voting is switched off for the league', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  renderPage(FEATURES.filter((f) => f !== 'voting'))
  expect(await screen.findByText('This vote is closed.')).toBeInTheDocument()
})

it('says when the vote link is unknown', async () => {
  resetDb()
  renderPage()
  expect(await screen.findByText('Vote not found')).toBeInTheDocument()
  expect(casts()).toEqual([])
  expect(db.writes).toEqual([])
})

it('keeps the choice and says so when the vote could not be saved', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: null, error: { message: 'Failed to fetch' } }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.')
  expect(screen.queryByText('Your vote has been recorded.')).not.toBeInTheDocument()

  delete db.rpcResults.cast_vote
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(rows('award_vote_entries')).toHaveLength(1)
})

it('answers an unexpected reply from the server like a failed save', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'something else', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.')
  expect(screen.queryByText('Your vote has been recorded.')).not.toBeInTheDocument()
})

it('counts a duplicate vote from this device as already recorded', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'already', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
})

it('shows the vote as closed when it closed while the page was open', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'closed', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('This vote is closed.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('shows the vote as closed when the coach replaced its link while the page was open', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'not_found', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('This vote is closed.')).toBeInTheDocument()
})

it('says so, and keeps the choice, when the vote cannot take more ballots', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'full', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('This vote has reached its limit of ballots and cannot take more.')
  expect(screen.queryByText('Your vote has been recorded.')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Submit Vote' })).toBeEnabled()
})

it('asks to try again when the nominees changed under the page', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  db.rpcResults.cast_vote = { data: 'not_nominated', error: null }
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.')
  expect(screen.queryByText('Your vote has been recorded.')).not.toBeInTheDocument()
})

it('offers a retry when the vote cannot be loaded, without showing a missing vote', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  db.rpcResults.vote_page = { data: null, error: { message: 'Failed to fetch' } }
  const user = userEvent.setup()
  renderPage()

  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByText('Vote not found')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Submit Vote' })).not.toBeInTheDocument()
  expect(casts()).toEqual([])

  delete db.rpcResults.vote_page
  await user.click(retry)
  expect(await screen.findByRole('button', { name: 'Hadi' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Omar' })).toBeInTheDocument()
})

it('offers a retry when the nominees\' names cannot be loaded, without showing a partial ballot', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  db.errors.players = { message: 'Failed to fetch' }
  const user = userEvent.setup()
  renderPage()

  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.queryByText('Vote not found')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Submit Vote' })).not.toBeInTheDocument()
  expect(db.writes).toEqual([])

  delete db.errors.players
  await user.click(retry)
  expect(await screen.findByRole('button', { name: 'Hadi' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Omar' })).toBeInTheDocument()
})

it('recovers from a rejected loading request', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  let reject!: (error: Error) => void
  db.holds['rpc:vote_page'] = new Promise((_, fail) => { reject = fail })
  const user = userEvent.setup()
  renderPage()

  await act(async () => { reject(new Error('Connection interrupted')) })
  const retry = await screen.findByRole('button', { name: 'Retry' })
  delete db.holds['rpc:vote_page']
  await user.click(retry)
  expect(await screen.findByRole('button', { name: 'Hadi' })).toBeInTheDocument()
})

it('re-enables submission after a rejected request and preserves the selected nominee', async () => {
  resetDb({ award_votes: [vote()], award_vote_nominations: nominations, players })
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  let reject!: (error: Error) => void
  db.holds['rpc:cast_vote'] = new Promise((_, fail) => { reject = fail })
  const submit = screen.getByRole('button', { name: 'Submit Vote' })
  await user.click(submit)
  expect(submit).toBeDisabled()

  await act(async () => { reject(new Error('Connection interrupted')) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.')
  expect(submit).toBeEnabled()
  delete db.holds['rpc:cast_vote']
  await user.click(submit)
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(rows('award_vote_entries')).toEqual([expect.objectContaining({ player_id: 'p5' })])
})

it('shows a closed vote without loading the nominees\' names', async () => {
  resetDb({ award_votes: [vote('closed')] })
  db.errors.players = { message: 'Failed to fetch' }
  renderPage()
  expect(await screen.findByText('This vote is closed.')).toBeInTheDocument()
})

it('does not mark a new ballot as submitted when the previous ballot finishes saving', async () => {
  resetDb({
    award_votes: [vote(), { ...vote(), id: 'v2', vote_token: 'tok-next', award_type: 'best_goal' }],
    award_vote_nominations: [...nominations, { award_vote_id: 'v2', player_id: 'p2' }],
    players,
  })
  const router = createMemoryRouter([
    { path: '/v/:voteToken', element: <InLeague><VotePage /></InLeague> },
  ], { initialEntries: ['/v/tok-v'] })
  const user = userEvent.setup()
  render(<RouterProvider router={router} />)
  await user.click(await screen.findByRole('button', { name: 'Hadi' }))
  let finish!: () => void
  db.holds['rpc:cast_vote'] = new Promise<void>((resolve) => { finish = resolve })
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))

  await act(async () => { await router.navigate('/v/tok-next') })
  await act(async () => { finish() })
  expect(await screen.findByRole('button', { name: 'Omar' })).toBeInTheDocument()
  expect(screen.queryByText('Your vote has been recorded.')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Hadi' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Submit Vote' })).toBeDisabled()

  delete db.holds['rpc:cast_vote']
  await user.click(screen.getByRole('button', { name: 'Omar' }))
  await user.click(screen.getByRole('button', { name: 'Submit Vote' }))
  expect(await screen.findByText('Your vote has been recorded.')).toBeInTheDocument()
  expect(rows('award_vote_entries').map((entry) => [entry.award_vote_id, entry.player_id]))
    .toEqual([['v1', 'p5'], ['v2', 'p2']])
})
