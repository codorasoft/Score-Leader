import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { backgroundLines, lastReport, microphoneServiceRuns, parseDevices } from '../scripts/adbOutput.ts'
import { REPORT_TITLE } from '../src/voice/diagnostics/report.ts'

describe('what the locked-screen script reads from adb', () => {
  it('lists devices with their state', () => {
    const output = '* daemon started successfully\r\nList of devices attached\r\nemulator-5554\tdevice\r\nABC123\tunauthorized\r\n\r\n'
    assert.deepEqual(parseDevices(output), [
      { serial: 'emulator-5554', state: 'device' },
      { serial: 'ABC123', state: 'unauthorized' },
    ])
  })

  it('sees a running microphone service, and nothing else, as one', () => {
    // As Android 16 prints it. Android 14 leaves out the 0x.
    const dump = (types: string) =>
      `  * ServiceRecord{c41480f u0 com.example.refereedemo/com.swmansion.audioapi.system.CentralizedForegroundService}
    startForegroundCount=1
    isForeground=true foregroundId=200 types=${types} foregroundNoti=Notification(channel=audio_recording4)`
    assert.equal(microphoneServiceRuns(dump('0x00000080')), true)
    assert.equal(microphoneServiceRuns(dump('00000080')), true)
    assert.equal(microphoneServiceRuns(dump('0x00000082')), true)
    assert.equal(microphoneServiceRuns(dump('0x00000002')), false)
    assert.equal(microphoneServiceRuns('ACTIVITY MANAGER SERVICES (dumpsys activity services)\n  (nothing)'), false)
  })

  it('finds the newest report in the system log and its background lines', () => {
    const at = '1800000000.1  123  456 I ReactNativeJS: [report] '
    const report = (percent: number) => [
      REPORT_TITLE,
      '== Session (stopped) ==',
      `Audio received 60.0 s = ${percent}% of the time`,
      '',
      '14:00:00 active for 5.0 s: audio for 99% of the time',
      `14:00:05 background for 55.0 s: audio for ${percent}% of the time`,
    ]
    const log = [...report(10), ...report(100)].map((line) => at + line).join('\r\n')
    const found = lastReport(`1800000000.0 1 1 I Other: noise\r\n${log}\r\n1800000000.2 1 1 I Other: noise`)
    assert.equal(found, report(100).join('\n'))
    assert.deepEqual(backgroundLines(found ?? ''), [
      '== Session (stopped) ==',
      'Audio received 60.0 s = 100% of the time',
      '14:00:05 background for 55.0 s: audio for 100% of the time',
    ])
    assert.equal(lastReport('nothing here'), null)
  })
})
