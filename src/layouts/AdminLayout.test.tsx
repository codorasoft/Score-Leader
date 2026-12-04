import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { InLeague } from '../test/league'
import { FEATURES, type FeatureKey } from '../lib/features'

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn() } }))
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ signOut: vi.fn() }) }))
vi.mock('../contexts/MyLeaguesContext', () => ({
  useMyLeagues: () => ({
    leagues: [{ id: 'L1', owner_id: 'u1', name: 'Eagles', slug: 'eagles', logo_url: null, created_at: '' }],
    profile: { max_leagues: 1 },
    refresh: vi.fn(),
  }),
}))
// The check itself has its own tests; here only that the layout carries it
vi.mock('../components/TodayReminder', () => ({ default: () => <div data-testid="today-reminder" /> }))
vi.mock('../lib/push', () => ({ keepPushRight: vi.fn(async () => {}) }))
const outboxLoaded = vi.hoisted(() => vi.fn())
vi.mock('../lib/pitchOutbox', async () => {
  outboxLoaded()
  const { createOutbox } = await import('../lib/outbox')
  return { outbox: createOutbox({ client: {} as never, storage: localStorage, isOnline: () => false }) }
})

import { keepPushRight } from '../lib/push'
import AdminLayout from './AdminLayout'

function renderAt(path: string, features: readonly FeatureKey[] = FEATURES) {
  render(<MemoryRouter initialEntries={[path]}><InLeague features={features}><AdminLayout /></InLeague></MemoryRouter>)
  // The phone's bottom bar is the last navigation
  return within(screen.getAllByRole('navigation').at(-1)!)
}

// The desktop bar lists every tab
const desktop = () => within(screen.getAllByRole('navigation')[0])

it('Home is the first tab and is marked current on the home page', () => {
  renderAt('/admin/eagles/home')
  const links = desktop().getAllByRole('link')
  // No New Session tab: sessions start from Home
  expect(links.map((l) => l.textContent)).toEqual(['Home', 'Players', 'History', 'Coach evaluation', 'Training plan', 'Coach Board', "Coach's schedule"])
  expect(links[0]).toHaveAttribute('href', '/admin/eagles/home')
  expect(links[0]).toHaveAttribute('aria-current', 'page')
})

it('History stays current inside a session', () => {
  const nav = renderAt('/admin/eagles/sessions/s1/players')
  expect(nav.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page')
  expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
})

it('Coach evaluation is a tab only with its feature, and is current on its pages', () => {
  const nav = renderAt('/admin/eagles/coach/players/p1', ['coach_eval'])
  expect(nav.getByRole('link', { name: 'Coach evaluation' })).toHaveAttribute('href', '/admin/eagles/coach')
  expect(nav.getByRole('link', { name: 'Coach evaluation' })).toHaveAttribute('aria-current', 'page')
})

describe("the phone's bottom bar", () => {
  it('shows three tabs and More when there are more than four, with the rest and the settings under More', async () => {
    const user = userEvent.setup()
    const bar = renderAt('/admin/eagles/home')
    expect(screen.getByRole('navigation', { name: 'Main menu' })).toHaveClass('fixed', 'bottom-0')
    expect(bar.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Players', 'History'])
    const more = bar.getByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await user.click(more)
    const menu = document.getElementById('more-menu')!
    expect(within(menu).getAllByRole('link').map((l) => l.textContent)).toEqual(['Coach evaluation', 'Training plan', 'Coach Board', "Coach's schedule", 'Leaderboard', 'League settings'])
    expect(within(menu).getByRole('link', { name: "Coach's schedule" })).toHaveAttribute('href', '/admin/eagles/schedule')
    expect(within(menu).getByRole('link', { name: 'Leaderboard' })).toHaveAttribute('href', '/l/eagles/leaderboard')
  })

  it('always has More for the leaderboard, even with few tabs', async () => {
    const user = userEvent.setup()
    const bar = renderAt('/admin/eagles/home', ['leaderboard'])
    expect(bar.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Players', 'History'])
    await user.click(bar.getByRole('button', { name: 'More' }))
    const menu = document.getElementById('more-menu')!
    expect(within(menu).getAllByRole('link').map((l) => l.textContent)).toEqual(['Leaderboard', 'League settings'])
  })

  it('leaves the leaderboard out of More when the league has it off', async () => {
    const user = userEvent.setup()
    const bar = renderAt('/admin/eagles/home', FEATURES.filter((f) => f !== 'leaderboard'))
    await user.click(bar.getByRole('button', { name: 'More' }))
    const menu = document.getElementById('more-menu')!
    expect(within(menu).queryByRole('link', { name: 'Leaderboard' })).not.toBeInTheDocument()
  })

  it('splits its full width between the tabs it has', () => {
    const bar = renderAt('/admin/eagles/home')
    const nav = bar.getAllByRole('link')[0].closest('nav') as HTMLElement
    expect(nav.style.gridTemplateColumns).toBe('repeat(4, minmax(0, 1fr))')
  })

  it('has three equal tabs and no More without the extra features', () => {
    const bar = renderAt('/admin/eagles/home', ['cards'])
    expect(bar.getAllByRole('link')).toHaveLength(3)
    expect(bar.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
    const nav = bar.getAllByRole('link')[0].closest('nav') as HTMLElement
    expect(nav.style.gridTemplateColumns).toBe('repeat(3, minmax(0, 1fr))')
  })

  it('with training only there are four tabs, and Training is current inside a training', () => {
    const nav = renderAt('/admin/eagles/trainings/t1', ['training'])
    const links = nav.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Home', 'Players', 'History', 'Training plan'])
    expect(nav.getByRole('link', { name: 'Training plan' })).toHaveAttribute('href', '/admin/eagles/trainings')
    expect(nav.getByRole('link', { name: 'Training plan' })).toHaveAttribute('aria-current', 'page')
    expect(nav.getByRole('link', { name: 'History' })).not.toHaveAttribute('aria-current')
  })

  it('with the schedule only there are four tabs, and Schedule is current on its page', () => {
    const nav = renderAt('/admin/eagles/schedule', ['schedule'])
    expect(nav.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'Players', 'History', "Coach's schedule"])
    expect(nav.getByRole('link', { name: "Coach's schedule" })).toHaveAttribute('aria-current', 'page')
    // A long name goes onto a second line on a phone instead of being cut off
    const label = nav.getByText("Coach's schedule")
    expect(label).toHaveClass('line-clamp-2')
    expect(label).not.toHaveClass('truncate')
  })

  it('marks More current on a page under it', () => {
    const bar = renderAt('/admin/eagles/lineups')
    expect(bar.getByRole('button', { name: 'More' }).className).toContain('text-white')
  })

  it('is left out on the match screen, so nothing sits between the coach and the match', () => {
    renderAt('/admin/eagles/sessions/s1/match/m1')
    expect(screen.queryByRole('navigation', { name: 'Main menu' })).not.toBeInTheDocument()
    expect(document.documentElement).not.toHaveClass('has-bottom-bar')
  })
})

it("carries the once-a-day check for today's items", () => {
  renderAt('/admin/eagles/players')
  expect(screen.getByTestId('today-reminder')).toBeInTheDocument()
})

describe('the morning notification', () => {
  beforeEach(() => { vi.mocked(keepPushRight).mockClear() })

  it("is kept right, in the app's language, when the admin area opens", () => {
    renderAt('/admin/eagles/players')
    expect(keepPushRight).toHaveBeenCalledTimes(1)
    expect(keepPushRight).toHaveBeenCalledWith('en')
  })

  it('is left alone without the schedule', () => {
    renderAt('/admin/eagles/players', FEATURES.filter((f) => f !== 'schedule'))
    expect(keepPushRight).not.toHaveBeenCalled()
  })
})

it('the match screen leads back to its session', () => {
  renderAt('/admin/eagles/sessions/s1/match/m1')
  expect(screen.getByRole('link', { name: /Booking/ })).toHaveAttribute('href', '/admin/eagles/sessions/s1')
})

it('loads the match outbox on any page when changes wait to be sent, and only then', async () => {
  renderAt('/admin/eagles/home')
  await new Promise((r) => setTimeout(r, 0))
  expect(outboxLoaded).not.toHaveBeenCalled()
  localStorage.setItem('scoreleader.outbox', JSON.stringify([{ id: 'o1' }]))
  try {
    renderAt('/admin/eagles/home')
    await waitFor(() => expect(outboxLoaded).toHaveBeenCalled())
  } finally { localStorage.clear() }
})

it("shows on any page what the server refused of this league's owner, except where the match screen does", async () => {
  const refused = (id: string) => JSON.stringify([{ id, at: '2026-12-01T19:30:00Z', status: 409, code: '23503', ops: [{ id, kind: 'insert', table: 'match_events', row: { id } }] }])
  localStorage.setItem('scoreleader.outbox.refused.someone-else', refused('other'))
  try {
    renderAt('/admin/eagles/home')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    cleanup()
    localStorage.setItem('scoreleader.outbox.refused.u1', refused('mine'))
    renderAt('/admin/eagles/home')
    expect(await screen.findByRole('alert')).toHaveTextContent('1 saved change could not be sent')
    cleanup()
    renderAt('/admin/eagles/sessions/s1/match/m1')
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  } finally { localStorage.clear() }
})
