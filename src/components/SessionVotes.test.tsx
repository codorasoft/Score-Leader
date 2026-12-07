import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { db, resetDb, rows } from '../test/fakeSupabase'
import { players } from '../test/fixtures'

vi.mock('../lib/supabase', async () => (await import('../test/fakeSupabase')).supabaseModule)

import { SessionVotes } from './SessionVotes'

const vote = (id: string, award_type: string, status = 'open', extra = {}) => ({
  id, league_id: 'L1', session_id: 's1', award_type, status, vote_token: `tok-${id}`, winner_player_id: null,
  created_at: `2026-09-20T20:0${id.slice(-1)}:00Z`, ...extra,
})
const at = (seconds: number) => new Date(Date.UTC(2026, 8, 20, 21, 0, 0) + seconds * 1000).toISOString()
const attendees = (n: number) => Array.from({ length: n }, (_, i) => ({ session_id: 's1', player_id: `att-${i}` }))

beforeEach(() => {
  resetDb({
    players,
    session_players: attendees(4),
    award_votes: [vote('v1', 'mvp'), vote('v2', 'fair_play', 'closed', { winner_player_id: 'p3' })],
    award_vote_nominations: [
      { award_vote_id: 'v1', player_id: 'p1' }, { award_vote_id: 'v1', player_id: 'p2' },
      { award_vote_id: 'v2', player_id: 'p3' }, { award_vote_id: 'v2', player_id: 'p4' },
    ],
    award_vote_entries: [
      { award_vote_id: 'v1', player_id: 'p2', created_at: at(0) }, { award_vote_id: 'v1', player_id: 'p2', created_at: at(60) },
      { award_vote_id: 'v1', player_id: 'p1', created_at: at(120) },
      { award_vote_id: 'v2', player_id: 'p3', created_at: at(0) },
    ],
  })
})

it('shows each vote with its nominees, counts and winner', async () => {
  render(<SessionVotes sessionId="s1" />)
  expect(await screen.findByText('3 votes', { exact: false })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Close vote · Winner: Omar/ })).toBeInTheDocument()
  expect(screen.getByText('Ali')).toBeInTheDocument()
  expect(screen.getByText('Winner: Sami')).toBeInTheDocument()
})

it('loads the votes with their nominees, names and ballots in one request, and who was present in another', async () => {
  render(<SessionVotes sessionId="s1" />)
  await screen.findByRole('button', { name: /Close vote/ })
  expect(db.reads).toBe(2)
})

it('closing a vote records the award and shows the vote as closed', async () => {
  render(<SessionVotes sessionId="s1" />)
  await userEvent.click(await screen.findByRole('button', { name: /Close vote · Winner: Omar/ }))
  await waitFor(() => expect(rows('award_votes').find((v) => v.id === 'v1')).toMatchObject({ status: 'closed', winner_player_id: 'p2' }))
  expect(rows('session_awards')).toMatchObject([{ session_id: 's1', award_type: 'mvp', winner_player_id: 'p2', decided_by: 'vote', is_tied: false }])
  await waitFor(() => expect(screen.queryByRole('button', { name: /Close vote/ })).not.toBeInTheDocument())
  expect(screen.getByText('Winner: Omar')).toBeInTheDocument()
})

it('still lets the coach pick between tied leaders', async () => {
  rows('award_vote_entries').push({ award_vote_id: 'v1', player_id: 'p1', created_at: at(180) })
  render(<SessionVotes sessionId="s1" />)
  expect(await screen.findByText('Tied — tap the winner to close the vote')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ali' }))
  await waitFor(() => expect(rows('session_awards')).toMatchObject([{ winner_player_id: 'p1', is_tied: true }]))
})

it('shows nothing when the session has no votes', async () => {
  resetDb({ players })
  const { container } = render(<SessionVotes sessionId="s1" />)
  await waitFor(() => expect(db.reads).toBeGreaterThan(0))
  expect(container).toBeEmptyDOMElement()
})

describe('ballots beside the players present', () => {
  it('shows an open vote\'s ballots next to the players present, and says ballots are not checked', async () => {
    render(<SessionVotes sessionId="s1" />)
    expect(await screen.findByText('Ballots: 3 · Players present: 4')).toBeInTheDocument()
    expect(screen.getByText('Anyone with the link can vote. Ballots are not checked against people.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('never calls the ballots verified or a turnout of unique voters', async () => {
    const { container } = render(<SessionVotes sessionId="s1" />)
    await screen.findByText('Ballots: 3 · Players present: 4')
    expect(container.textContent).not.toMatch(/verified|unique|turnout/i)
  })

  it('shows it for the open vote only', async () => {
    render(<SessionVotes sessionId="s1" />)
    await screen.findByText('Ballots: 3 · Players present: 4')
    expect(screen.getAllByText(/Players present/)).toHaveLength(1)
  })

  it('warns when there are more ballots than players present, and still lets the coach close', async () => {
    rows('award_vote_entries').push(
      { award_vote_id: 'v1', player_id: 'p2', created_at: at(200) }, { award_vote_id: 'v1', player_id: 'p2', created_at: at(260) },
    )
    render(<SessionVotes sessionId="s1" />)
    expect(await screen.findByText('Ballots: 5 · Players present: 4')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('More ballots than players present. Check before you close the vote, or reset it.')
    expect(screen.getByRole('button', { name: /Close vote · Winner: Omar/ })).toBeEnabled()
  })

  it('warns about many ballots within a few seconds', async () => {
    resetDb({
      players, session_players: attendees(12),
      award_votes: [vote('v1', 'mvp')],
      award_vote_nominations: [{ award_vote_id: 'v1', player_id: 'p1' }, { award_vote_id: 'v1', player_id: 'p2' }],
      award_vote_entries: Array.from({ length: 10 }, (_, i) => ({ award_vote_id: 'v1', player_id: 'p2', created_at: at(i) })),
    })
    render(<SessionVotes sessionId="s1" />)
    expect(await screen.findByText('Ballots: 10 · Players present: 12')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Many ballots arrived within a few seconds.')
  })

  it('shows neither the players present nor a too-many-ballots warning when who was present cannot be read', async () => {
    rows('award_vote_entries').push(
      { award_vote_id: 'v1', player_id: 'p2', created_at: at(200) }, { award_vote_id: 'v1', player_id: 'p2', created_at: at(260) },
    )
    db.errors.session_players = { message: 'Failed to fetch' }
    render(<SessionVotes sessionId="s1" />)
    expect(await screen.findByText('5 votes', { exact: false })).toBeInTheDocument()
    expect(screen.queryByText(/Players present/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('resetting a vote', () => {
  it('offers a reset for an open vote only', async () => {
    render(<SessionVotes sessionId="s1" />)
    await screen.findByText('Ballots: 3 · Players present: 4')
    expect(screen.getAllByRole('button', { name: 'Reset vote' })).toHaveLength(1)
  })

  it('asks first, and does nothing when cancelled', async () => {
    const user = userEvent.setup()
    render(<SessionVotes sessionId="s1" />)
    await user.click(await screen.findByRole('button', { name: 'Reset vote' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Reset this vote?')).toBeInTheDocument()
    expect(within(dialog).getByText(/old link stops working/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(db.rpcs.filter((c) => c.fn === 'reset_vote')).toEqual([])
    expect(rows('award_vote_entries').filter((e) => e.award_vote_id === 'v1')).toHaveLength(3)
  })

  it('clears the ballots, shows the new link, and says the old one no longer works', async () => {
    const user = userEvent.setup()
    render(<SessionVotes sessionId="s1" />)
    expect(await screen.findByText(/tok-v1/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Reset vote' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset vote' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Vote reset. Share the new link below; the old one no longer works.')
    expect(db.rpcs.filter((c) => c.fn === 'reset_vote')).toEqual([{ fn: 'reset_vote', args: { p_vote_id: 'v1' } }])
    expect(await screen.findByText('Ballots: 0 · Players present: 4')).toBeInTheDocument()
    expect(screen.queryByText(/tok-v1/)).not.toBeInTheDocument()
    expect(screen.getByText(new RegExp(String(rows('award_votes').find((v) => v.id === 'v1')?.vote_token)))).toBeInTheDocument()
    // the other vote is untouched
    expect(rows('award_vote_entries').filter((e) => e.award_vote_id === 'v2')).toHaveLength(1)
  })

  it('says so when the reset did not happen', async () => {
    const user = userEvent.setup()
    render(<SessionVotes sessionId="s1" />)
    await user.click(await screen.findByRole('button', { name: 'Reset vote' }))
    db.rpcResults.reset_vote = { data: null, error: { message: 'Failed to fetch' } }
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset vote' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Could not reset the vote. Try again.')
    expect(screen.getByText(/tok-v1/)).toBeInTheDocument()
    expect(rows('award_vote_entries').filter((e) => e.award_vote_id === 'v1')).toHaveLength(3)
  })

  it('says so when the vote was closed meanwhile and the reset found nothing to do', async () => {
    const user = userEvent.setup()
    render(<SessionVotes sessionId="s1" />)
    await user.click(await screen.findByRole('button', { name: 'Reset vote' }))
    db.rpcResults.reset_vote = { data: null, error: null }
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reset vote' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Could not reset the vote. Try again.')
  })
})
