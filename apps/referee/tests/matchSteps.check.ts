import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { MatchEvent } from '../src/domain/match.ts'
import type { Action, MatchSetup, Moment } from '../src/domain/types.ts'
import { translate, type Translate } from '../src/i18n/translate.ts'
import {
  backFrom, canOwnGoal, describe as describeEvent, leftToRight, MATCH, nameFinder, playerChoices, playing, swapChoices, timelineEntries,
  type Step,
} from '../src/screens/match/steps.ts'
import { FakeTime, goal, openMatch, openSql, ownGoal, SETUP, START, swap, undo } from './helpers.ts'

const en: Translate = (key, params) => translate('en', key, params)
const ar: Translate = (key, params) => translate('ar', key, params)

function open() {
  const time = new FakeTime()
  const match = openMatch(openSql(), time)
  return { time, match }
}

const ids = (choices: ReturnType<typeof playerChoices>) => choices.map(({ team, players }) => [team.id, players.map((player) => player.id)])

describe('backFrom: where the phone\'s Back goes', () => {
  const moment: Moment = { commandId: 'c1', occurredAt: '2026-12-04T17:00:00.000Z', clock: { period: 1, elapsedSeconds: 12 } }

  it('goes from the assist and from the own goal to "Who scored?", with the same moment', () => {
    assert.deepEqual(backFrom({ kind: 'assist', moment, scorerId: 'g1' }), { kind: 'scorer', moment })
    assert.deepEqual(backFrom({ kind: 'ownGoal', moment }), { kind: 'scorer', moment })
  })

  it('goes from the card\'s colour to its player, and from its minutes to its colour, with the same moment and player', () => {
    assert.deepEqual(backFrom({ kind: 'cardType', moment, playerId: 'g1' }), { kind: 'cardWho', moment })
    assert.deepEqual(backFrom({ kind: 'cardMinutes', moment, playerId: 'g1' }), { kind: 'cardType', moment, playerId: 'g1' })
  })

  it('goes from the swap\'s second player to its first, with the same moment', () => {
    assert.deepEqual(backFrom({ kind: 'swapWith', moment, firstId: 'g1' }), { kind: 'swap', moment })
  })

  it('goes from every other question to the match', () => {
    const others: Step[] = [{ kind: 'scorer', moment }, { kind: 'cardWho', moment }, { kind: 'swap', moment }, { kind: 'measurements' }, { kind: 'match' }]
    for (const step of others) assert.deepEqual(backFrom(step), MATCH)
    const { match } = open()
    match.record(START)
    match.record(goal('g1'))
    const event = match.getState().events[0] as MatchEvent
    assert.deepEqual(backFrom({ kind: 'undo', event }), MATCH)
  })
})

describe('playing and playerChoices', () => {
  it('puts team 1 first, whatever the order of the teams in the setup', () => {
    const setup: MatchSetup = { ...SETUP, teams: [...SETUP.teams].reverse() }
    assert.deepEqual(playing(setup).map((team) => team.id), ['green', 'blue'])
  })

  it('offers the players of both playing teams, never the waiting team', () => {
    const { match } = open()
    assert.deepEqual(ids(playerChoices(SETUP, match.getState())), [['green', ['g1', 'g2']], ['blue', ['b1', 'b2']]])
  })

  it('offers only the scorer\'s teammates for the assist, without the scorer', () => {
    const { match } = open()
    assert.deepEqual(ids(playerChoices(SETUP, match.getState(), 'g1')), [['green', ['g2']]])
    assert.deepEqual(ids(playerChoices(SETUP, match.getState(), 'b2')), [['blue', ['b1']]])
  })

  it('follows the lineup after a swap', () => {
    const { match } = open()
    match.record(START)
    match.record(swap('g1', 'green', 'b1', 'blue'))
    assert.deepEqual(ids(playerChoices(SETUP, match.getState())), [['green', ['g2', 'b1']], ['blue', ['g1', 'b2']]])
    assert.deepEqual(ids(playerChoices(SETUP, match.getState(), 'g1')), [['blue', ['b2']]])
  })
})

describe('canOwnGoal', () => {
  it('is offered when somebody plays in a playing team', () => {
    const { match } = open()
    assert.equal(canOwnGoal(SETUP, match.getState()), true)
  })

  it('is not offered when nobody is on the pitch', () => {
    const { match } = open()
    assert.equal(canOwnGoal(SETUP, { ...match.getState(), lineup: { y1: 'yellow' } }), false)
  })
})

describe('describe: one event in words', () => {
  function events(...actions: Action[]): MatchEvent[] {
    const { match } = open()
    match.record(START)
    for (const action of actions) assert.equal(match.record(action), null)
    return match.getState().events
  }
  const nameOf = nameFinder(SETUP)

  it('names goal, own goal, cards and swap in English and Arabic with the same words as before', () => {
    const [scored, own, red, yellow, swapped] = events(
      goal('g1', 'g2'), ownGoal('b1'),
      { type: 'card', payload: { playerId: 'b2', teamId: 'blue', card: 'red', suspensionMinutes: 2 } },
      { type: 'card', payload: { playerId: 'g2', teamId: 'green', card: 'yellow' } },
      swap('g1', 'green', 'b1', 'blue'),
    )
    assert.equal(describeEvent(scored!, en, nameOf), translate('en', 'match.undoGoal', { name: 'g1' }))
    assert.equal(describeEvent(own!, en, nameOf), translate('en', 'match.undoOwnGoal', { name: 'b1' }))
    assert.equal(describeEvent(red!, en, nameOf), translate('en', 'match.undoRed', { name: 'b2' }))
    assert.equal(describeEvent(yellow!, en, nameOf), translate('en', 'match.undoYellow', { name: 'g2' }))
    assert.equal(describeEvent(swapped!, en, nameOf), translate('en', 'match.undoSwap', { a: 'g1', b: 'b1' }))
    assert.equal(describeEvent(scored!, ar, nameOf), translate('ar', 'match.undoGoal', { name: 'g1' }))
    assert.equal(describeEvent(own!, ar, nameOf), translate('ar', 'match.undoOwnGoal', { name: 'b1' }))
  })

  it('shows "?" for a player who is not in the setup', () => {
    assert.equal(nameFinder(SETUP)('nobody'), '?')
  })
})

describe('timelineEntries', () => {
  it('leaves out what was undone, and keeps the order', () => {
    const { time, match } = open()
    match.record(START)
    time.pass(10)
    match.record(goal('g1'))
    time.pass(10)
    match.record(goal('b1'))
    const target = match.getState().events[1]!.commandId
    match.record(undo(target))
    assert.deepEqual(timelineEntries(SETUP, match.getState()).map(({ event }) => event.commandId), [match.getState().events[0]!.commandId])
  })

  it('gives the time with added time past the period, the team\'s colour and the assist', () => {
    const { time, match } = open()
    match.record(START)
    time.pass(65)
    match.record(goal('g1', 'g2'))
    time.pass(7 * 60 - 65 + 30)
    match.record(ownGoal('b1'))
    const [first, second] = timelineEntries(SETUP, match.getState())
    assert.equal(first!.time, leftToRight('01:05'))
    assert.equal(first!.team?.id, 'green')
    assert.equal(first!.assistId, 'g2')
    assert.equal(second!.time, leftToRight('07:00 +00:30'))
    // An own goal shows the team it counts for
    assert.equal(second!.team?.id, 'green')
    assert.equal(second!.assistId, undefined)
  })
})

describe('swapChoices: the players a swap offers', () => {
  it('offers every team of the booking, the waiting one too, in the setup\'s order', () => {
    const { match } = open()
    assert.deepEqual(ids(swapChoices(SETUP, match.getState())), [['green', ['g1', 'g2']], ['blue', ['b1', 'b2']], ['yellow', ['y1']]])
  })

  it('offers only the other teams once the first player is chosen, as he is now', () => {
    const { match } = open()
    assert.deepEqual(ids(swapChoices(SETUP, match.getState(), 'g1')), [['blue', ['b1', 'b2']], ['yellow', ['y1']]])
    assert.deepEqual(ids(swapChoices(SETUP, match.getState(), 'y1')), [['green', ['g1', 'g2']], ['blue', ['b1', 'b2']]])
    match.record(swap('g1', 'green', 'y1', 'yellow'))
    // g1 waits in yellow now, and y1 plays in green
    assert.deepEqual(ids(swapChoices(SETUP, match.getState(), 'g1')), [['green', ['g2', 'y1']], ['blue', ['b1', 'b2']]])
  })

  it('leaves out a team with nobody in it', () => {
    const empty: MatchSetup = { ...SETUP, lineup: { g1: 'green', b1: 'blue' } }
    const { match } = { match: openMatch(openSql(), new FakeTime(), { setup: empty }) }
    assert.deepEqual(ids(swapChoices(empty, match.getState())), [['green', ['g1']], ['blue', ['b1']]])
  })
})
