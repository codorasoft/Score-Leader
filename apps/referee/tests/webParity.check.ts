import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { elapsedAt, formatDuration } from '../src/domain/clock.ts'
import { cardAction, swapAction } from '../src/domain/actions.ts'
import { lastUndoable, type MatchEvent } from '../src/domain/match.ts'
import { openSuspensions, suspensionStart } from '../src/domain/suspensions.ts'
import type { Action } from '../src/domain/types.ts'
import { ar } from '../src/i18n/ar.ts'
import { en } from '../src/i18n/en.ts'
import { pluralForm, translate } from '../src/i18n/translate.ts'
import { TEAM_HEX } from '../src/ui/theme.ts'
import { FakeTime, goal, newId, openMatch, openSql, ownGoal, SETUP, START, swap, undo } from './helpers.ts'
import * as web from './webRules.ts'

/** A small repeatable random generator (mulberry32), so a failure can be run again. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One of our events as the rows the web app would have saved for it. */
function asWebRows(event: MatchEvent): (string | number | null)[][] {
  const clock = event.clock.elapsedSeconds
  switch (event.type) {
    case 'goal': {
      const { playerId, assistId } = event.payload
      const row = ['goal', playerId, event.teamId, clock, null]
      return assistId === undefined ? [row] : [row, ['assist', assistId, event.teamId, clock, null]]
    }
    case 'own_goal':
      return [['own_goal', event.payload.playerId, event.teamId, clock, null]]
    case 'card':
      return [[`${event.payload.card}_card`, event.payload.playerId, event.teamId, clock, event.payload.suspensionMinutes ?? null]]
    case 'swap': {
      const { playerA, teamA, playerB, teamB } = event.payload
      return [['swap', playerA, teamB, clock, null], ['swap', playerB, teamA, clock, null]]
    }
  }
}

describe('the same taps in the web app and here', () => {
  it('give the same score, teams, events and next undo, over 300 random matches', () => {
    const counts: Record<string, number> = {}
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed)
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
      const time = new FakeTime()
      const ours = openMatch(openSql(), time)
      ours.record(START)
      let theirs: web.WebState = {
        match: { id: 'm1', team1_id: 'green', team2_id: 'blue', period: 1, team1_score: 0, team2_score: 0 },
        events: [],
        teamPlayers: Object.entries(SETUP.lineup).map(([player_id, team_id]) => ({ player_id, team_id })),
      }

      for (let step = 0; step < 25; step++) {
        time.pass(1 + Math.floor(next() * 20))
        const elapsed = ours.elapsed()
        const common = {
          match: theirs.match, clock: { elapsed_seconds: elapsed, minute: Math.floor(elapsed / 60) }, newId, now: new Date(time.now()).toISOString(),
        }
        const lineup = ours.getState().lineup
        const teamOf = (id: string) => lineup[id] ?? assert.fail()
        const playing = Object.keys(lineup).filter((id) => teamOf(id) !== 'yellow')
        const player = pick(playing)
        const other = pick(Object.keys(lineup).filter((id) => id !== player))
        const team = teamOf(player)
        const choice = pick(['goal', 'goal', 'assisted', 'own', 'card', 'swap', 'undo', 'undo'] as const)

        let action: Action
        let ops
        // The web app also offers the other team's players for an assist. The sync design refuses them, so this app does not.
        if (choice === 'goal' || (choice === 'assisted' && teamOf(other) !== team)) {
          action = goal(player, undefined, team)
          ops = web.goalOps({ ...common, scorerId: player, scorerTeamId: team, assisterId: null, assisterTeamId: null })
        } else if (choice === 'assisted') {
          action = goal(player, other, team)
          ops = web.goalOps({ ...common, scorerId: player, scorerTeamId: team, assisterId: other, assisterTeamId: team })
        } else if (choice === 'own') {
          action = ownGoal(player, team)
          ops = web.ownGoalOps({ ...common, playerId: player, creditedTeamId: team === 'green' ? 'blue' : 'green' })
        } else if (choice === 'card') {
          const suspensionMinutes = pick([2, 3, null] as const)
          action = { type: 'card', payload: { playerId: player, teamId: team, card: 'red', ...(suspensionMinutes && { suspensionMinutes }) } }
          ops = web.cardOps({ ...common, playerId: player, teamId: team, cardType: 'red_card', suspensionMinutes })
        } else if (choice === 'swap') {
          if (teamOf(other) === team) continue
          action = swap(player, team, other, teamOf(other))
          ops = web.swapOps({ ...common, p1: { id: player, teamId: team }, p2: { id: other, teamId: teamOf(other) } })
        } else {
          const event = web.findLastUndoable(theirs.events)
          const last = lastUndoable(ours.getState())
          assert.equal(last === null, event === null)
          if (!last || !event) continue
          action = undo(last.commandId)
          ops = web.undoOps({ match: theirs.match, event, events: theirs.events, newId })
        }
        counts[choice] = (counts[choice] ?? 0) + 1
        assert.equal(ours.record(action), null)
        theirs = web.overlayPending(ops, theirs)

        const where = `seed ${seed}, step ${step}, ${choice}`
        const state = ours.getState()
        const { team1_score, team2_score } = theirs.match
        assert.deepEqual(state.score, { green: team1_score, blue: team2_score }, where)
        assert.deepEqual(web.scoreFromGoals(theirs.match, theirs.events), { team1_score, team2_score }, where)
        assert.deepEqual(state.lineup, Object.fromEntries(theirs.teamPlayers.map((row) => [row.player_id, row.team_id])), where)
        assert.deepEqual(
          state.events.filter((event) => !event.undone).flatMap(asWebRows),
          theirs.events.map((row) => [row.event_type, row.player_id, row.team_id, row.elapsed_seconds, row.suspension_minutes]),
          where,
        )
      }
    }
    // Nothing was left out by chance
    for (const kind of ['goal', 'assisted', 'own', 'card', 'swap', 'undo']) assert.ok((counts[kind] ?? 0) > 100, kind)
  })

  it('give the same card rows for every player on the pitch: yellow, and red with 2 or 3 minutes, started at the confirm', () => {
    for (const [playerId, teamId] of Object.entries(SETUP.lineup).filter(([, team]) => team !== 'yellow')) {
      for (const [colour, minutes] of [['yellow', null], ['red', 2], ['red', 3]] as const) {
        const time = new FakeTime()
        const ours = openMatch(openSql(), time)
        ours.record(START)
        time.pass(75)
        // The tap on Card, then 35 seconds in the questions before the confirm, as in the emulator run
        const tap = ours.moment()
        time.pass(35)
        const confirm = new Date(time.now()).toISOString()
        const action = cardAction(ours.getState(), playerId, colour, minutes ?? undefined, colour === 'red' ? confirm : undefined)!
        assert.equal(ours.record(action, tap), null)
        const theirs = web.overlayPending(web.cardOps({
          match: { id: 'm1', team1_id: 'green', team2_id: 'blue', period: 1, team1_score: 0, team2_score: 0 },
          clock: { elapsed_seconds: 75, minute: 1 }, newId, now: confirm,
          playerId, teamId, cardType: `${colour}_card`, suspensionMinutes: minutes,
        }), {
          match: { id: 'm1', team1_id: 'green', team2_id: 'blue', period: 1, team1_score: 0, team2_score: 0 },
          events: [],
          teamPlayers: Object.entries(SETUP.lineup).map(([player_id, team_id]) => ({ player_id, team_id })),
        })
        const where = `${playerId} ${colour} ${minutes}`
        assert.deepEqual(
          ours.getState().events.flatMap(asWebRows),
          theirs.events.map((row) => [row.event_type, row.player_id, row.team_id, row.elapsed_seconds, row.suspension_minutes]),
          where,
        )
        assert.deepEqual(ours.getState().score, { green: theirs.match.team1_score, blue: theirs.match.team2_score }, where)
        // The web's suspension_started_at is the confirm, and so is ours; the full time is left at the confirm
        const [card] = ours.getState().events
        assert.ok(card?.type === 'card', where)
        const started = theirs.events[0]?.suspension_started_at ?? null
        assert.equal(colour === 'red' ? new Date(suspensionStart(card)).toISOString() : null, started, where)
        assert.deepEqual(openSuspensions(ours.getState(), time.now()).map((s) => s.remainingSeconds), colour === 'red' ? [minutes * 60] : [], where)
      }
    }
  })

  it('give the same swap for every pair of players, waiting ones too: the same teams after, and the same refusals', () => {
    const ids = Object.keys(SETUP.lineup)
    for (const first of ids) {
      for (const second of ids) {
        const time = new FakeTime()
        const ours = openMatch(openSql(), time)
        ours.record(START)
        time.pass(30)
        const teamPlayers = Object.entries(SETUP.lineup).map(([player_id, team_id]) => ({ player_id, team_id }))
        const theirs: web.WebState = {
          match: { id: 'm1', team1_id: 'green', team2_id: 'blue', period: 1, team1_score: 0, team2_score: 0 }, events: [], teamPlayers,
        }
        const action = swapAction(ours.getState(), first, second)
        // The web app's handleSwap returns without saving for two players of one team (MatchTrackerPage.tsx)
        const webSaves = SETUP.lineup[first] !== SETUP.lineup[second]
        assert.equal(action !== null, webSaves, `${first} ⇄ ${second}`)
        if (!action) continue
        assert.equal(ours.record(action), null)
        const after = web.overlayPending(web.swapOps({
          match: theirs.match, clock: { elapsed_seconds: 30, minute: 0 }, newId, now: new Date(time.now()).toISOString(),
          p1: { id: first, teamId: SETUP.lineup[first]! }, p2: { id: second, teamId: SETUP.lineup[second]! },
        }), theirs)
        assert.deepEqual(ours.getState().lineup, Object.fromEntries(after.teamPlayers.map((row) => [row.player_id, row.team_id])), `${first} ⇄ ${second}`)
        assert.deepEqual(ours.getState().events.flatMap(asWebRows), after.events.map((row) => [row.event_type, row.player_id, row.team_id, row.elapsed_seconds, row.suspension_minutes]))
      }
    }
  })

  it('give the same time on the clock', () => {
    const startedAt = Date.parse('2026-12-04T17:00:00.250Z')
    for (const status of ['stopped', 'running', 'paused'] as const) {
      for (const elapsedSeconds of [0, 61, 419]) {
        for (const later of [-5000, 0, 999, 1000, 59_750, 3_600_000]) {
          const running = status === 'running'
          assert.equal(
            elapsedAt({ period: 1, status, startedAt: running ? startedAt : null, elapsedSeconds }, startedAt + later),
            web.matchElapsed({
              timer_status: status, timer_started_at: running ? new Date(startedAt).toISOString() : null, timer_elapsed_seconds: elapsedSeconds,
            }, startedAt + later),
          )
        }
      }
    }
    for (const seconds of [0, 9, 60, 419, 5999, 6000]) assert.equal(formatDuration(seconds), web.formatDuration(seconds))
  })
})

it('has the web app’s team colours', () => {
  assert.deepEqual(Object.keys(TEAM_HEX), [...web.TEAM_COLORS])
  for (const [color, hex] of Object.entries(TEAM_HEX)) assert.equal(hex, web.teamStyle(color).hex)
})

it('uses the web app’s words wherever both have the key', () => {
  for (const [language, texts] of Object.entries({ ar, en })) {
    const locale: unknown = JSON.parse(readFileSync(new URL(`../../../src/locales/${language}.json`, import.meta.url), 'utf8'))
    let shared = 0
    for (const [key, text] of Object.entries(texts)) {
      const theirs = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], locale)
      if (typeof theirs !== 'string') continue
      assert.equal(text, theirs, `${language} ${key}`)
      shared++
    }
    assert.ok(shared >= 40, `${shared} shared keys`)
  }
})

it('says counted words as the web app does, plural form by plural form, for any count', () => {
  // i18next looks for `key_<form>` and else `key`. Ours are `key.<form>`, chosen by pluralForm.
  const forms = ['one', 'two', 'few', 'many', 'other'] as const
  const bases = new Set(Object.keys(en).flatMap((key) => {
    const [, base, form] = key.match(/^(.*)\.(\w+)$/) ?? []
    return base && forms.includes(form as (typeof forms)[number]) ? [base] : []
  }))
  let compared = 0
  for (const language of ['ar', 'en'] as const) {
    const locale: unknown = JSON.parse(readFileSync(new URL(`../../../src/locales/${language}.json`, import.meta.url), 'utf8'))
    const rules = new Intl.PluralRules(language)
    for (const base of bases) {
      const parts = base.split('.')
      const parent = parts.slice(0, -1).reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], locale) as
        Record<string, unknown> | undefined
      const last = parts.at(-1) ?? ''
      const theirs = (form: string) => {
        const text = parent?.[`${last}_${form}`] ?? parent?.[last]
        return typeof text === 'string' ? text : undefined
      }
      if (!forms.some((form) => theirs(form))) continue
      for (let count = 1; count <= 120; count++) {
        const form = pluralForm(language, count)
        const key = `${base}.${form}` as keyof typeof en
        // Without the marks that keep a value in the other script together
        const mine = translate(language, key, { count }).replace(/[⁨⁩]/g, '')
        assert.equal(mine, theirs(rules.select(count))?.replaceAll('{{count}}', String(count)), `${language} ${base} ${count}`)
        compared++
      }
    }
  }
  // card.min in both languages: 2 × 120
  assert.ok(compared >= 240, `${compared} compared`)
})
