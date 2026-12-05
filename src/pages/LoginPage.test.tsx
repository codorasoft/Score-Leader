import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { inArabic } from '../test/arabic'

vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, signIn: vi.fn() }) }))

import LoginPage from './LoginPage'

const renderPage = () => render(<MemoryRouter><LoginPage /></MemoryRouter>)
const note = /Changes made at the pitch are still waiting on this phone/

beforeEach(() => localStorage.clear())

it('says when changes wait on this phone for their account to sign in, and nothing about them', async () => {
  localStorage.setItem('scoreleader.outbox', JSON.stringify([{ id: 'o1', kind: 'insert', table: 'match_events', row: { id: 'g1' }, owner: 'ann', league: 'L1' }]))
  const { unmount } = renderPage()
  expect(screen.getByText(note).textContent).toBe('Changes made at the pitch are still waiting on this phone. They will be sent when the account that made them signs in here again.')
  unmount()
  await inArabic(() => {
    const page = renderPage()
    expect(screen.getByText(/ما زالت على هذا الهاتف تغييرات/)).toBeInTheDocument()
    page.unmount()
  })
})

it.each([null, '[]', 'damaged'])('says nothing when none wait (saved: %s)', (saved) => {
  if (saved !== null) localStorage.setItem('scoreleader.outbox', saved)
  renderPage()
  expect(screen.queryByText(note)).not.toBeInTheDocument()
})
