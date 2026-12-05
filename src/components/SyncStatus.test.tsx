import { render, screen, act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'
import { SyncStatus } from './SyncStatus'
import { createOutbox } from '../lib/outbox'
import { inArabic } from '../test/arabic'

const memoryStorage = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
}

const memoryWarning = 'Changes are only kept in this open page. Keep it open until they finish sending.'

it('stays hidden when nothing is waiting, then shows how many changes are saved on the phone', async () => {
  const client = { from: () => ({ insert: vi.fn(), update: vi.fn(), delete: vi.fn() }) } as never
  const outbox = createOutbox({ client, storage: memoryStorage(), isOnline: () => false })
  const { container } = render(<SyncStatus outbox={outbox} />)
  expect(container).toBeEmptyDOMElement()

  await act(async () => {
    await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } })
    await outbox.runOrQueue({ id: '2', kind: 'insert', table: 'match_events', row: { id: 'g2' } })
  })
  expect(screen.getByRole('status')).toHaveTextContent('No signal')
  expect(screen.getByRole('status')).toHaveTextContent('2 changes saved on this phone')
})

it('retries sending when tapped', async () => {
  const insert = vi.fn().mockResolvedValue({ error: null, status: 201 })
  let online = false
  const outbox = createOutbox({ client: { from: () => ({ insert, update: vi.fn(), delete: vi.fn() }) } as never, storage: memoryStorage(), isOnline: () => online })
  await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } })
  render(<SyncStatus outbox={outbox} />)
  online = true
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try now' })) })
  expect(insert).toHaveBeenCalledWith({ id: 'g1' })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

it('keeps a warning on screen about saved changes the server refused, until it is dismissed', async () => {
  const insert = vi.fn().mockResolvedValue({ error: { message: 'violates foreign key constraint', code: '23503' }, status: 409 })
  let online = false
  const outbox = createOutbox({ client: { from: () => ({ insert, update: vi.fn(), delete: vi.fn() }) } as never, storage: memoryStorage(), isOnline: () => online })
  await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } })
  render(<SyncStatus outbox={outbox} />)
  online = true
  await act(async () => { await outbox.flush() })

  // Nothing is waiting any more, but the warning stays
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('1 saved change could not be sent')
  expect(screen.getByRole('alert')).toHaveTextContent('Check the score and the timeline')
  fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('warns when storage is blocked, keeps the warning while sending, and clears it after delivery', async () => {
  let finish!: (result: { error: null; status: number }) => void
  const insert = vi.fn(() => new Promise<{ error: null; status: number }>((resolve) => { finish = resolve }))
  let online = false
  const outbox = createOutbox({
    client: { from: () => ({ insert, update: vi.fn(), delete: vi.fn() }) } as never,
    storage: { getItem: () => { throw new Error('Storage blocked') }, setItem: () => { throw new Error('Storage blocked') } },
    isOnline: () => online,
  })
  const { container } = render(<SyncStatus outbox={outbox} />)
  expect(container).toBeEmptyDOMElement()
  await act(async () => { await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } }) })
  expect(screen.getByRole('status')).toHaveTextContent(memoryWarning)
  expect(screen.queryByText(/saved on this phone/)).not.toBeInTheDocument()

  online = true
  let sent!: Promise<boolean>
  await act(async () => { sent = outbox.flush() })
  expect(screen.getByRole('status')).toHaveTextContent('Sending saved changes')
  expect(screen.getByRole('status')).toHaveTextContent(memoryWarning)
  expect(screen.queryByRole('button', { name: 'Try now' })).not.toBeInTheDocument()
  await act(async () => { finish({ error: null, status: 201 }); await sent })
  expect(container).toBeEmptyDOMElement()
})

it('warns for memory fallback even when its in-memory writes succeed', async () => {
  const client = { from: () => ({ insert: vi.fn(), update: vi.fn(), delete: vi.fn() }) } as never
  const outbox = createOutbox({ client, storage: memoryStorage(), persistent: false, isOnline: () => false })
  await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } })
  render(<SyncStatus outbox={outbox} />)
  expect(screen.getByRole('status')).toHaveTextContent(memoryWarning)
  expect(screen.queryByText(/saved on this phone/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try now' })).toBeInTheDocument()
})

it('only restores the saved-on-phone message after the entire queue is persisted again', async () => {
  const stored = memoryStorage()
  let full = true
  const storage = {
    getItem: stored.getItem,
    setItem: (key: string, value: string) => { if (full) throw new Error('Quota exceeded'); stored.setItem(key, value) },
  }
  const client = { from: () => ({ insert: vi.fn(), update: vi.fn(), delete: vi.fn() }) } as never
  const outbox = createOutbox({ client, storage, isOnline: () => false })
  render(<SyncStatus outbox={outbox} />)
  await act(async () => { await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } }) })
  expect(screen.getByRole('status')).toHaveTextContent(memoryWarning)

  full = false
  await act(async () => { await outbox.runOrQueue({ id: '2', kind: 'insert', table: 'match_events', row: { id: 'g2' } }) })
  expect(screen.getByRole('status')).toHaveTextContent('2 changes saved on this phone')
  expect(screen.queryByText(memoryWarning)).not.toBeInTheDocument()
  expect(JSON.parse(stored.getItem('scoreleader.outbox')!)).toHaveLength(2)
})

it('explains temporary storage in Arabic', async () => {
  await inArabic(async () => {
    const client = { from: () => ({ insert: vi.fn(), update: vi.fn(), delete: vi.fn() }) } as never
    const outbox = createOutbox({ client, storage: memoryStorage(), persistent: false, isOnline: () => false })
    await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } })
    const { unmount } = render(<SyncStatus outbox={outbox} />)
    expect(screen.getByRole('status')).toHaveTextContent('التغييرات محفوظة في هذه الصفحة المفتوحة فقط. أبقِها مفتوحة حتى يكتمل إرسالها.')
    expect(screen.queryByText(/محفوظ على هذا الهاتف/)).not.toBeInTheDocument()
    unmount()
  })
})

it('shows an account its own waiting and refused changes, and of another account only that some are waiting', async () => {
  const insert = vi.fn().mockResolvedValue({ error: { message: 'refused' }, status: 403 })
  let online = true
  const outbox = createOutbox({
    client: { from: () => ({ insert, update: vi.fn(), delete: vi.fn() }) } as never,
    storage: memoryStorage(), isOnline: () => online, login: async () => ({ account: 'ann' }),
  })
  await outbox.runOrQueue({ id: '1', kind: 'insert', table: 'match_events', row: { id: 'g1' } }, { owner: 'ann' })
  online = false
  await outbox.runOrQueue({ id: '2', kind: 'insert', table: 'match_events', row: { id: 'g2' } }, { owner: 'ann' })

  const held = /will be sent when the account that made them signs in here again/
  const { rerender } = render(<SyncStatus outbox={outbox} owner="ann" />)
  expect(screen.getByRole('alert')).toHaveTextContent('1 saved change could not be sent')
  expect(screen.getByRole('status')).toHaveTextContent('1 change saved on this phone')
  expect(screen.queryByText(held)).not.toBeInTheDocument()

  rerender(<SyncStatus outbox={outbox} owner="ben" />)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(screen.getByText(held)).toBeInTheDocument()
})

describe('the list of refused changes', () => {
  const refusal = { error: { message: 'violates foreign key constraint', code: '23503' }, status: 409 }
  const about = { match: 'm1', number: 3, at: '2026-12-01T19:30:00Z', names: { p1: 'Sami' } }
  const goal = (id: string) => ({ id, kind: 'insert' as const, table: 'match_events', row: { id, event_type: 'goal', player_id: 'p1', elapsed_seconds: 65 } })
  const refusing = (storage = memoryStorage()) => createOutbox({
    client: { from: () => ({ insert: vi.fn().mockResolvedValue(refusal), update: vi.fn(), delete: vi.fn() }) } as never,
    storage, isOnline: () => true, login: async () => ({ account: 'ann' }),
  })

  it('says what it was, when, in which match and why, with the details for support', async () => {
    const outbox = refusing()
    await outbox.runOrQueue(goal('g1'), { owner: 'ann', league: 'L1', about })
    render(<SyncStatus outbox={outbox} owner="ann" />)
    const item = screen.getByRole('listitem')
    expect(item).toHaveTextContent('⚽ Goal — Sami')
    expect(item).toHaveTextContent('01:05')
    expect(item).toHaveTextContent(/Match #3 · .*Dec.* · Something it needs was changed or deleted on the server\./)
    expect(screen.getByRole('alert')).toHaveTextContent('OK removes this list from this phone.')
    expect(screen.getByText('Details for support').parentElement).toHaveTextContent('violates foreign key constraint')
  })

  it('is in Arabic for an Arabic coach', async () => {
    const outbox = refusing()
    await outbox.runOrQueue(goal('g1'), { owner: 'ann', league: 'L1', about })
    await outbox.runOrQueue(goal('g2'), { owner: 'ann', league: 'L1', about })
    await inArabic(() => {
      const { unmount } = render(<SyncStatus outbox={outbox} owner="ann" />)
      expect(screen.getByRole('alert')).toHaveTextContent('تعذّر إرسال تغييرين محفوظين')
      expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('⚽ هدف — Sami')
      expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('مباراة #3')
      unmount()
    })
  })

  it('says when there was no room to keep it', async () => {
    const stored = memoryStorage()
    const outbox = refusing({ getItem: stored.getItem, setItem: () => { throw new Error('Quota exceeded') } })
    await outbox.runOrQueue(goal('g1'), { owner: 'ann', league: 'L1', about })
    render(<SyncStatus outbox={outbox} owner="ann" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Note it down before you close this page')
    expect(screen.getByRole('listitem')).toHaveTextContent('⚽ Goal — Sami')
  })

  it('OK removes only what was on the screen', async () => {
    const storage = memoryStorage()
    const outbox = refusing(storage)
    await outbox.runOrQueue(goal('g1'), { owner: 'ann', league: 'L1', about })
    render(<SyncStatus outbox={outbox} owner="ann" />)
    await refusing(storage).runOrQueue(goal('g2'), { owner: 'ann', league: 'L1', about: { ...about, names: { p1: 'Omar' } } })
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringContaining('Omar')])
  })

  it('a number left by an older version is still shown, without a list', () => {
    const storage = memoryStorage()
    storage.setItem('scoreleader.outbox.rejected', '2')
    render(<SyncStatus outbox={refusing(storage)} owner="ann" />)
    expect(screen.getByRole('alert')).toHaveTextContent('2 saved changes could not be sent')
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
