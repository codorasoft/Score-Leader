import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { useLeague } from '../contexts/LeagueContext'

vi.mock('../contexts/MyLeaguesContext', () => ({
  useMyLeagues: () => ({
    leagues: [{ id: 'L1', owner_id: 'ann', name: 'Eagles', slug: 'eagles', logo_url: null, created_at: '' }],
    profile: { features: [] },
  }),
}))
vi.mock('../layouts/AdminLayout', () => ({
  default: function Shown() {
    const league = useLeague()
    return <p>{league.id} of {league.owner_id}</p>
  },
}))

import AdminLeagueRoute from './AdminLeagueRoute'

it('tells the match screen whose league it is: changes made there are kept for that account', () => {
  render(
    <MemoryRouter initialEntries={['/admin/eagles']}>
      <Routes><Route path="/admin/:slug" element={<AdminLeagueRoute />} /></Routes>
    </MemoryRouter>,
  )
  expect(screen.getByText('L1 of ann')).toBeInTheDocument()
})
