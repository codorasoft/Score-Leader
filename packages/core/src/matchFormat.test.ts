import { PRESETS, DEFAULT_FORMAT, presetName, periodsFor, periodLabelKey, periodLength, totalSeconds, periodAfter, nextStep, periodSecondsAtStart } from './matchFormat.ts'
const m = (o: Partial<Parameters<typeof nextStep>[1]> = {}) => ({ period: 1, period_seconds: [], team1_score: 0, team2_score: 0, timer_status: 'running' as const, status: 'active' as const, ...o })

it('DEFAULT_FORMAT is Quick: 1 × 7 min, limit 2, no extra time, no penalties, stay', () =>
  expect(DEFAULT_FORMAT).toEqual({ period_count: 1, period_minutes: 7, extra_time_minutes: null, penalties: false, goal_limit: 2, draw_rule: 'stay' }))
it('presetName recognises each preset, ignores draw_rule for knockout, else custom', () => {
  expect(presetName(PRESETS.halves)).toBe('halves')
  expect(presetName({ ...PRESETS.knockout, draw_rule: 'draw' })).toBe('knockout')
  expect(presetName({ ...PRESETS.quick, period_minutes: 8 })).toBe('custom')
})
it('periodsFor: quick = [1]; halves = [1,2]; knockout = [1,2,3,4,5] with kinds', () => {
  expect(periodsFor(PRESETS.quick).map(p => p.number)).toEqual([1])
  expect(periodsFor(PRESETS.knockout).map(p => [p.number, p.kind, p.minutes])).toEqual([[1,'regular',10],[2,'regular',10],[3,'extra',5],[4,'extra',5],[5,'penalties',null]])
})
it('periodLabelKey: single period says full match; halves and extra time named', () => {
  expect(periodLabelKey(1, PRESETS.quick)).toBe('match.period.full')
  expect(periodLabelKey(2, PRESETS.halves)).toBe('match.period.second')
  expect(periodLabelKey(4, PRESETS.knockout)).toBe('match.period.extra2')
})
it('periodLength in seconds; null for penalties', () => {
  expect(periodLength(1, PRESETS.quick)).toBe(420); expect(periodLength(3, PRESETS.knockout)).toBe(300); expect(periodLength(5, PRESETS.knockout)).toBeNull()
})
it('totalSeconds sums finished periods and the current clock', () => expect(totalSeconds({ period_seconds: [640, 600] }, 45)).toBe(1285))
describe('periodAfter', () => {
  it('halves: after period 2 nothing follows, level or not', () => { expect(periodAfter(PRESETS.halves, 2, true)).toBeNull(); expect(periodAfter(PRESETS.halves, 2, false)).toBeNull() })
  it('knockout: after period 2 extra time only when level; after ET2 penalties only when level', () => {
    expect(periodAfter(PRESETS.knockout, 2, true)?.number).toBe(3); expect(periodAfter(PRESETS.knockout, 2, false)).toBeNull()
    expect(periodAfter(PRESETS.knockout, 4, true)?.number).toBe(5); expect(periodAfter(PRESETS.knockout, 4, false)).toBeNull()
  })
  it('penalties without extra time follow regular time directly', () =>
    expect(periodAfter({ ...PRESETS.halves, penalties: true }, 2, true)?.number).toBe(5))
})
describe('nextStep', () => {
  it('quick: goal limit ends the match at once', () => expect(nextStep(PRESETS.quick, m({ team1_score: 2 }), 100)).toEqual({ kind: 'endMatch', reason: 'goalLimit' }))
  it('goal limit does not apply in extra time', () =>
    expect(nextStep({ ...PRESETS.knockout, goal_limit: 2 }, m({ period: 3, period_seconds: [600, 600], team1_score: 2 }), 30)).toEqual({ kind: 'endPeriod', period: 3, timeUp: false }))
  it('halves: in play before time → endPeriod not timeUp; after time → timeUp', () => {
    expect(nextStep(PRESETS.halves, m(), 100)).toEqual({ kind: 'endPeriod', period: 1, timeUp: false })
    expect(nextStep(PRESETS.halves, m(), 600)).toEqual({ kind: 'endPeriod', period: 1, timeUp: true })
  })
  it('halves: between periods → startPeriod 2', () =>
    expect(nextStep(PRESETS.halves, m({ period: 1, period_seconds: [612], timer_status: 'stopped' }), 612)).toEqual({ kind: 'startPeriod', period: 2 }))
  it('halves: after period 2, level → draw; leader → endMatch timeUp', () => {
    expect(nextStep(PRESETS.halves, m({ period: 2, period_seconds: [600, 600], timer_status: 'stopped' }), 600)).toEqual({ kind: 'draw' })
    expect(nextStep(PRESETS.halves, m({ period: 2, period_seconds: [600, 600], timer_status: 'stopped', team1_score: 1 }), 600)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
  })
  it('the stay rule never ends level: the final period over with no winner → endMatch timeUp (decideResult settles it)', () => {
    const stopped = m({ period: 2, period_seconds: [600, 600], timer_status: 'stopped' })
    expect(nextStep({ ...PRESETS.halves, draw_rule: 'stay' }, stopped, 600)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
    expect(nextStep(PRESETS.quick, m({ period_seconds: [420], timer_status: 'stopped' }), 420)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
  })
  it('knockout: level after ET2 → penalties; period 5 → penalties', () => {
    expect(nextStep(PRESETS.knockout, m({ period: 4, period_seconds: [600,600,300,300], timer_status: 'stopped' }), 300)).toEqual({ kind: 'penalties' })
    expect(nextStep(PRESETS.knockout, m({ period: 5 }), 0)).toEqual({ kind: 'penalties' })
  })
})

describe('open extra time (no set length, ended by the referee)', () => {
  const open = { ...PRESETS.knockout, extra_time_minutes: 0 }
  const openNoPens = { ...open, penalties: false }

  it('is one stretch with no limit, not two halves', () => {
    expect(periodsFor(open).map(p => [p.number, p.kind, p.minutes])).toEqual([[1,'regular',10],[2,'regular',10],[3,'extra',Infinity],[5,'penalties',null]])
    expect(periodLength(3, open)).toBe(Infinity)
    expect(periodLabelKey(3, open)).toBe('match.period.extra')
    // Fixed extra time keeps its two named halves
    expect(periodLabelKey(3, PRESETS.knockout)).toBe('match.period.extra1')
  })

  it('is its own format, not the knockout preset', () => expect(presetName(open)).toBe('custom'))

  it('follows normal time only when the match is level', () => {
    expect(periodAfter(open, 2, true)?.number).toBe(3)
    expect(periodAfter(open, 2, false)).toBeNull()
  })

  it('is followed by penalties when still level, and by nothing when there is a leader', () => {
    expect(periodAfter(open, 3, true)?.kind).toBe('penalties')
    expect(periodAfter(open, 3, false)).toBeNull()
    expect(periodAfter(openNoPens, 3, true)).toBeNull()
  })

  it('never runs out of time while it is being played', () => {
    expect(nextStep(open, m({ period: 3, period_seconds: [600, 600] }), 5400)).toEqual({ kind: 'endPeriod', period: 3, timeUp: false })
  })

  it('once the referee ends it: a leader wins, level goes to penalties or the draw rule', () => {
    const ended = { period: 3, period_seconds: [600, 600, 480], timer_status: 'stopped' as const }
    expect(nextStep(open, m({ ...ended, team1_score: 1 }), 480)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
    expect(nextStep(open, m(ended), 480)).toEqual({ kind: 'penalties' })
    expect(nextStep({ ...openNoPens, draw_rule: 'draw' }, m(ended), 480)).toEqual({ kind: 'draw' })
    expect(nextStep({ ...openNoPens, draw_rule: 'stay' }, m(ended), 480)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
  })

  it('a goal limit does not end it', () =>
    expect(nextStep({ ...open, goal_limit: 1 }, m({ period: 3, period_seconds: [600, 600], team1_score: 1 }), 10).kind).toBe('endPeriod'))
})

describe('periodSecondsAtStart: the recorded times line up with the period numbers', () => {
  it('a one-period match going into extra time (period 3) records 0 for the 2nd half it never had', () => {
    expect(periodSecondsAtStart([420], 3)).toEqual([420, 0])
  })
  it('leaves the times alone when the periods are consecutive', () => {
    expect(periodSecondsAtStart([600], 2)).toEqual([600])
    expect(periodSecondsAtStart([600, 600], 3)).toEqual([600, 600])
    expect(periodSecondsAtStart([420, 0, 300], 4)).toEqual([420, 0, 300])
  })
  it('never drops a recorded time', () => expect(periodSecondsAtStart([600, 600, 300], 2)).toEqual([600, 600, 300]))

  it('so the end of extra time is recognised after a one-period match', () => {
    const quickOpen = { ...PRESETS.quick, extra_time_minutes: 0 }
    const ended = m({ period: 3, period_seconds: [...periodSecondsAtStart([420], 3), 480], timer_status: 'stopped', team1_score: 1 })
    expect(nextStep(quickOpen, ended, 480)).toEqual({ kind: 'endMatch', reason: 'timeUp' })
  })
})
