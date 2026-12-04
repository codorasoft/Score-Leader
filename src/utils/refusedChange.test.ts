import i18n from 'i18next'
import type { OutboxOp, Refused } from '../lib/outbox'
import { event, match, players } from '../test/fixtures'
import { inArabic } from '../test/arabic'
import { aboutOps, cardOps, goalOps, interceptionOps, ownGoalOps, swapOps, undoOps } from './pitchOps'
import { describeRefused } from './refusedChange'

const [sami, omar] = players
const m1 = match('m1')
let n = 0
const common = { match: m1, clock: { elapsed_seconds: 754, minute: 12 }, newId: () => `n${n++}`, now: '2026-12-01T19:30:00Z' }
const team = m1.team1_id

const refuse = (ops: OutboxOp[], events = [] as ReturnType<typeof event>[], why: Partial<Refused> = { status: 409, code: '23503' }): Refused => {
  const about = aboutOps(ops, { match: m1, players, events, now: common.now })
  return { id: ops[0].id, at: common.now, status: 0, ...why, ops: ops.map((op) => ({ ...op, about })) }
}
const words = (item: Refused) => describeRefused(item, i18n.t)
const clockOp = (values: Record<string, unknown>): OutboxOp[] => [{ id: 'c', kind: 'update', table: 'matches', match: { id: 'm1' }, values }]

const goal = goalOps({ ...common, scorerId: sami.id, scorerTeamId: team, assisterId: omar.id })
const card = (cardType: 'yellow_card' | 'red_card') => cardOps({ ...common, playerId: sami.id, teamId: team, cardType, suspensionMinutes: null })
const swap = swapOps({ ...common, p1: { id: sami.id, teamId: team }, p2: { id: omar.id, teamId: m1.team2_id } })
const scored = event('e1', 'm1', sami.id, team, 'goal', { elapsed_seconds: 65 })

it.each([
  ['a goal', refuse(goal), `⚽ Goal — ${sami.name} · assist: ${omar.name}`, '12:34'],
  ['only the assist', refuse([goal[1]]), `assist: ${omar.name}`, '12:34'],
  ['only the score', refuse([goal[2]]), 'Score change', null],
  ['an own goal', refuse(ownGoalOps({ ...common, playerId: sami.id, creditedTeamId: team })), `⚽ Own goal — ${sami.name}`, '12:34'],
  ['a yellow card', refuse(card('yellow_card')), `🟨 Yellow card — ${sami.name}`, '12:34'],
  ['a red card', refuse(card('red_card')), `🟥 Red card — ${sami.name}`, '12:34'],
  ['an interception', refuse(interceptionOps({ ...common, playerId: sami.id, teamId: team })), `🛡️ Interception — ${sami.name}`, '12:34'],
  ['a swap', refuse(swap), `↔ Swap — ${sami.name} ⇄ ${omar.name}`, '12:34'],
  ['an undone goal', refuse(undoOps({ match: m1, event: scored, events: [scored] }), [scored]), `↶ Undo: ⚽ Goal — ${sami.name}`, '01:05'],
  ['a start', refuse(clockOp({ timer_status: 'running' })), '▶ Start', null],
  ['a pause', refuse(clockOp({ timer_status: 'paused', timer_elapsed_seconds: 61 })), '⏸ Pause', '01:01'],
  ['the end of a period', refuse(clockOp({ timer_status: 'stopped', timer_elapsed_seconds: 420 })), '⏹ End of the period', '07:00'],
  ['going to penalties', refuse(clockOp({ timer_status: 'stopped', period: 5 })), 'Go to penalties', null],
  ['anything else', refuse(clockOp({ status: 'active' })), 'Change in the match', null],
])('names %s', (_, item, what, clock) => {
  expect(words(item)).toMatchObject({ what, clock })
})

it('names an undone swap by both players', () => {
  const rows = [event('e1', 'm1', sami.id, m1.team2_id, 'swap'), event('e2', 'm1', omar.id, team, 'swap', { related_event_id: 'e1' })]
  const item = refuse(undoOps({ match: m1, event: rows[0], events: rows }), rows)
  expect(words(item).what).toBe(`↶ Undo: ↔ Swap — ${sami.name} ⇄ ${omar.name}`)
})

it('still describes one an older version saved, without names', () => {
  const { about, ...op } = refuse(goal).ops[0]
  expect(about).toBeDefined()
  expect(words({ ...refuse(goal), ops: [op as OutboxOp] }).what).toBe('⚽ Goal — ?')
})

it.each([
  ['the match is gone', { status: 400, code: 'P0001' }, /changed or deleted/],
  ['the league is gone', { status: 403, code: '42501' }, /changed or deleted/],
  ['the player is gone', { status: 409, code: '23503' }, /changed or deleted/],
  ['no rows were changed', { status: 204 }, /changed or deleted/],
  ['a value it does not know', { status: 400, code: '22P02' }, /did not accept/],
  ['a refusal without a code', { status: 403 }, /did not accept/],
])('says why: %s', (_, why, text) => {
  expect(words(refuse(goal, [], why)).why).toMatch(text)
})

it('speaks Arabic', async () => {
  await inArabic(() => {
    expect(words(refuse(goal))).toEqual({
      what: `⚽ هدف — ${sami.name} · تمريرة: ${omar.name}`, clock: '12:34', why: 'تغيّر على الخادم شيء يعتمد عليه هذا التسجيل أو حُذف.',
    })
  })
})
