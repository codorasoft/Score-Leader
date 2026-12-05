import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  commandText, judge, namesHeard, normalWords, parsePlayers, parseTrials, score, scoreReport, wordErrors, type ListedPlayer,
} from '../scripts/voiceScore.ts'

// The web app's own files, loaded as they are and not type-checked with this project's settings
const web = (file: string): Promise<unknown> => import(new URL(`../../../supabase/functions/_shared/${file}`, import.meta.url).href)
const { words } = await web('voiceNames.ts') as { words: (text: string) => string[] }
const { VOICE_ACTIONS } = await web('voiceCommand.ts') as { VOICE_ACTIONS: readonly string[] }
const { understandLocally } = await web('voiceLocal.ts') as {
  understandLocally: (text: string, players: ListedPlayer[]) => { action: string; playerId: string | null; otherId: string | null } | null
}

const file = readFileSync(new URL('../docs/voice-sentences.tsv', import.meta.url), 'utf8')
const table = file.split(/\r?\n/).map((line) => line.split('\t'))
const players = parsePlayers(file)
const sentences = table.filter((cells) => cells.length === 5 && cells[0] !== 'id')
  .map(([id = '', , , say = '', expected = '']) => ({ id, say, expected }))

describe('scoring', () => {
  it('counts the words that were changed, left out or added', () => {
    const errors = (said: string, heard: string) => wordErrors(normalWords(said), normalWords(heard))
    assert.equal(errors('هدف ليث من خالد', 'هدف ليث من خالد'), 0)
    assert.equal(errors('هدف ليث من خالد', 'هدف ليس من خالد'), 1)
    assert.equal(errors('هدف ليث من خالد', 'هدف خالد'), 2)
    assert.equal(errors('هدف ليث', 'هدف يا ليث الآن'), 2)
    assert.equal(errors('هدف ليث', ''), 2)
    assert.equal(errors('', 'هدف ليث'), 2)
    assert.equal(errors('a b c', 'x a b'), 2)
  })

  it('does not count spelling as hearing, and normalises as the web app does', () => {
    assert.deepEqual(normalWords('وقّف الكُرة، أحمد ٣ 2'), ['وقف', 'الكره', 'احمد', '3', '2'])
    for (const { say } of sentences) assert.deepEqual(normalWords(say), words(say), say)
  })

  it('tells what is dangerous from what is only a nuisance', () => {
    assert.equal(judge('goal ليث + خالد', 'goal ليث + خالد'), 'right')
    assert.equal(judge('goal أبو علي', 'goal ابو علي'), 'right')
    assert.equal(judge('goal ليث', 'goal خالد'), 'wrong')
    assert.equal(judge('goal ليث + خالد', 'goal خالد + ليث'), 'wrong')
    assert.equal(judge('goal ليث + خالد', 'goal ليث'), 'wrong')
    assert.equal(judge('goal ليث', 'own_goal ليث'), 'wrong')
    assert.equal(judge('red_card خالد 2', 'red_card خالد 3'), 'wrong')
    assert.equal(judge('goal ليث', 'ask goal'), 'asked')
    assert.equal(judge('yellow_card سامي', 'ask yellow_card'), 'asked')
    assert.equal(judge('goal ليث', 'ask yellow_card'), 'wrong')
    assert.equal(judge('ask goal', 'ask goal'), 'right')
    assert.equal(judge('ask goal', 'goal محمد سالم'), 'wrong')
    assert.equal(judge('pause', 'none'), 'missed')
    assert.equal(judge('none', 'none'), 'right')
    assert.equal(judge('none', 'goal ليث'), 'wrong')
  })

  const results = [
    '# a comment',
    'id\tdialect\tsay\texpected\theard\tgot\tms',
    '1\tlevantine\tهدف ليث\tgoal ليث\tهدف ليث\tgoal ليث\t400',
    '2\tlevantine\tوقّف\tpause\t-\t-\t900',
    '3\tmsa\tأحسنت يا يوسف\tnone\tهدف يا يوسف\tgoal يوسف\t1200',
    '4\tmsa\tتراجع\tundo\t\t\t',
  ].join('\r\n')

  it('reads a table as a spreadsheet writes it, and leaves out what was not tried', () => {
    const { trials, notRun } = parseTrials(results)
    assert.equal(notRun, 1)
    assert.deepEqual(score(trials), {
      trials: 3, wordErrorRate: 2 / 6, names: null, verdicts: { right: 1, asked: 0, missed: 1, wrong: 1 }, falseAlarms: 1, medianMs: 900, p90Ms: 1200,
    })
    assert.deepEqual(score([]), { trials: 0, wordErrorRate: null, names: null, verdicts: null, falseAlarms: 0, medianMs: null, p90Ms: null })
  })

  it('counts the names that were written as the list spells them, with a word joined in front or without «ال»', () => {
    const listed = parsePlayers('#player\tليث\tgreen\tyes\n#player\tمحمد العجل\tgreen\tyes\n#player\tأسامة\tblue\tyes\n#player\tAhmad Saleh\tblue\tyes')
    assert.deepEqual(listed[3], { id: 'Ahmad Saleh', name: 'Ahmad Saleh', team: 'blue', playing: true })
    const trial = (say: string, heard: string | null) => ({ labels: {}, say, expected: 'x', heard, got: null, ms: null })
    assert.deepEqual(namesHeard([
      trial('هدف ليث', 'هدف ليس'),
      trial('قطع كرة للعجل', 'قطع كره العجل'),
      trial('صفرا لأسامة', 'صفرا لاسامه'),
      trial('هدف أحمد', 'هدف احمد'),
      trial('هدف ليث من خالد', null),
    ], listed), { said: 3, heard: 2 })
    assert.equal(namesHeard([trial('وقّف', 'وقف')], listed), null)
    assert.match(scoreReport(['#player\tليث\tgreen\tyes', 'say\texpected\theard', 'هدف ليث\tgoal ليث\tهدف ليس'].join('\n'), []),
      /names written as in the list: 0 of 1 \(0\.0%\)/)
  })

  it('can let the web app’s rules make the commands out of what was heard', () => {
    const heard = [
      '#player\tليث\tgreen\tyes', '#player\tخالد\tgreen\tyes', '#player\tيوسف\tblue\tyes',
      'say\texpected\theard\tgot',
      'هدف ليث\tgoal ليث\tهدف ليث\tignored',
      'هدف ليث من خالد\tgoal ليث + خالد\tهدف ليس من خالد\t',
      'وقّف\tpause\t-\t',
      'تراجع\tundo\t\t',
    ].join('\r\n')
    const rules = (text: string) => commandText(understandLocally(text, parsePlayers(heard)))
    const { trials, notRun } = parseTrials(heard, rules)
    assert.equal(notRun, 1)
    assert.deepEqual(trials.map(({ got }) => got), ['goal ليث', 'none', 'none'])
    assert.match(scoreReport(heard, [], rules), /WRONG {3}0 of 3/)
    assert.throws(() => parseTrials('say\texpected\ngoal\tgoal', rules), /no column "heard"/)
  })

  it('groups, and names every wrong one', () => {
    const report = scoreReport(results, ['dialect'])
    assert.match(report, /dialect = levantine: 2 sentences\n {2}WRONG {3}0 of 2/)
    assert.match(report, /dialect = msa: 1 sentences\n {2}WRONG {3}1 of 1/)
    assert.match(report, /said "أحسنت يا يوسف", heard "هدف يا يوسف", expected "none", got "goal يوسف"/)
    assert.throws(() => scoreReport(results, ['noise']), /no column "noise"/)
    assert.throws(() => parseTrials('say\theard\nx\ty'), /no column "expected"/)
    assert.match(scoreReport(file, []), /No sentence in this table has been tried yet/)
  })
})

describe('the sentences to test with', () => {
  it('use the web app’s actions and players of the list', () => {
    assert.ok(sentences.length >= 60)
    assert.equal(new Set(sentences.map(({ id }) => id)).size, sentences.length)
    for (const { id, expected } of sentences) {
      if (expected === 'none') continue
      const [, ask, action = '', names = ''] = /^(ask )?(\w+)(?: (.+))?$/.exec(expected) ?? []
      assert.ok(VOICE_ACTIONS.includes(action) && action !== 'unknown', `${id}: ${expected}`)
      if (ask) continue
      for (const name of names.replace(/ [23]$/, '').split(' + ').filter(Boolean)) {
        assert.ok(players.some((player) => player.name === name), `${id}: ${name}`)
      }
    }
  })

  it('are never read wrongly by the web app’s rules on the phone, when every word is heard right', () => {
    const trials = sentences.map(({ id, say, expected }) =>
      ({ labels: { id }, say, expected, heard: say, got: commandText(understandLocally(say, players)), ms: null }))
    const { verdicts, names } = score(trials, players)
    assert.deepEqual(trials.filter(({ expected, got }) => judge(expected, got) === 'wrong').map(({ say, got }) => [say, got]), [])
    assert.ok(names && names.said > 60 && names.heard === names.said, JSON.stringify(names))
    console.log(`the web app's rules on the phone: ${JSON.stringify(verdicts)}; what they leave open goes to Claude there`)
    assert.ok((verdicts?.right ?? 0) >= 25)
  })
})
