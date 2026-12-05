import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, it } from 'node:test'
import type { BatteryReading } from '../../src/voice/diagnostics/battery.ts'
import { LazyEngine } from '../../src/voice/engine/lazyEngine.ts'
import type { CaptureEngine } from '../../src/voice/engine/types.ts'
import { Listening } from '../../src/voice/listening.ts'
import { FakeEngine, settle } from './fakeEngine.ts'

const BATTERY: BatteryReading = { wall: 0, level: 0.5, state: 'on battery', saver: false, optimised: true }
const loud = { samples: Array.from({ length: 1_600 }, () => 0.1), sampleRate: 16_000 }

describe('listening', () => {
  let engine: FakeEngine
  let ms: number
  let disk: Map<string, string>
  let diskFull: boolean
  let printed: string[]
  let listening: Listening

  const open = (over: CaptureEngine = engine) => new Listening({
    engine: over,
    missingPermission: async () => null,
    appState: () => 'active',
    now: () => ({ mono: ms, wall: 1_800_000_000_000 + ms }),
    readBattery: async () => BATTERY,
    files: {
      read: (name) => disk.get(name) ?? null,
      write: (name, text) => {
        if (diskFull) throw new Error('disk full')
        disk.set(name, text)
      },
    },
    appInfo: ['test'],
    print: (line) => printed.push(line),
  })

  beforeEach(() => {
    engine = new FakeEngine()
    ms = 0
    disk = new Map()
    diskFull = false
    printed = []
    listening = open()
  })
  afterEach(() => listening.session.stop('test over'))

  async function start(): Promise<void> {
    ms += 2_000
    const started = listening.startPressed()
    await settle()
    engine.open()
    await started
    assert.equal(listening.session.getState().phase, 'recording')
  }
  const hear = (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      ms += 100
      engine.handlers?.onAudio(loud)
    }
  }

  it('touches no microphone and no disk by being there', async () => {
    await settle()
    assert.equal(engine.starts, 0)
    assert.equal(disk.size, 0)
    assert.equal(listening.health(), null)
  })

  it('knows whether sound really arrives', async () => {
    await start()
    assert.equal(listening.health(), 'waiting')
    hear(5)
    assert.equal(listening.health(), 'live')
    ms += 3_000
    assert.equal(listening.health(), 'stalled')
  })

  it('ignores the second tap of a double tap, also when it lands on the other button', async () => {
    await start()
    ms += 200
    listening.stopPressed()
    assert.equal(listening.session.getState().phase, 'recording')
    ms += 1_000
    listening.stopPressed()
    await settle()
    assert.equal(listening.session.getState().phase, 'idle')
    assert.ok(printed.some((line) => line.includes('Audio received')))
  })

  it('goes on when the phone can not write the measurements', async () => {
    diskFull = true
    await start()
    hear(120)
    assert.equal(listening.health(), 'live')
    assert.equal(listening.report().split('Could not save the report: disk full').length, 2)
  })

  it('lets no error of the measuring out into the app', async () => {
    await start()
    const broken = { get samples(): number[] { throw new Error('buffer gone') }, sampleRate: 16_000 }
    assert.doesNotThrow(() => engine.handlers?.onAudio(broken))
    assert.doesNotThrow(() => engine.handlers?.onAudio(broken))
    assert.equal(listening.session.getState().phase, 'recording')
    assert.equal(listening.report().split('Measuring failed: buffer gone').length, 2)
  })

  it('keeps the numbers of an app that was killed, and nothing but text', async () => {
    await start()
    hear(65)
    const next = open()
    assert.equal(next.previousWasCutShort, true)
    assert.match(next.report(), /Saved by an earlier run[^]*Audio received 60/)
    assert.deepEqual([...disk.keys()].sort(), ['report-a.txt', 'report-b.txt'])
    assert.ok([...disk.values()].join('').length < 20_000)
  })

  it('says so when the audio library can not be loaded, and tries again at the next Start', async () => {
    let loads = 0
    const lazy = new LazyEngine('lazy', async () => {
      loads += 1
      if (loads === 1) throw new Error('library missing')
      return engine
    })
    listening = open(lazy)
    assert.equal(loads, 0)
    ms += 2_000
    await listening.startPressed()
    assert.deepEqual(listening.session.getState().problem, { code: 'start_failed', detail: 'library missing' })
    assert.equal(lazy.isHoldingMicrophone(), false)
    await start()
    assert.equal(loads, 2)
  })
})

it('has no way to the match: its code, its storage, its clock or the network', () => {
  const folder = new URL('../../src/voice/', import.meta.url)
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
  assert.ok(files.length > 10)
  const allowed = /^(\.\.?\/(?!.*(domain|data|screens|services|ports))[\w./]+|react-native|react-native-audio-api|expo-battery|expo-file-system)$/
  for (const file of files) {
    const code = readFileSync(new URL(file.replaceAll('\\', '/'), folder), 'utf8')
    for (const [, from = ''] of code.matchAll(/(?:from |import\()'([^']+)'/g)) assert.match(from, allowed, file)
    assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|WebSocket|enableFileOutput/, file)
  }
})
