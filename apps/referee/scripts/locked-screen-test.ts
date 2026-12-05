/**
 * The locked-screen test, the same way every time, for one Android phone or emulator. Run it from apps/referee:
 *
 *   node scripts/locked-screen-test.ts --minutes 15 [--apk path/to/app-release.apk] [--doze] [--serial <adb serial>]
 *
 * A person does what a coach would do: open a match, give the permission, start listening, and at the end unlock and stop.
 * The script installs the app, waits for the microphone service, locks the screen, waits without touching the phone,
 * collects the system's side of the story and the app's own report, and prints both. It judges nothing.
 *
 * A charging phone never goes into Doze. If the phone is on a cable the script tells Android that it is unplugged, and
 * takes that back at the end. The battery level means nothing in that case: use adb over Wi-Fi to measure the battery.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { backgroundLines, lastReport, microphoneServiceRuns, parseDevices } from './adbOutput.ts'

const APP = 'com.example.refereedemo'
/** The app's own lines, and the places where Android and the audio library report what JS is never told. */
const LOG_TAGS = [
  'ReactNativeJS:V',
  'CentralizedForegroundService:V',
  'ForegroundServiceManager:V',
  'RecordingNotificationReceiver:V',
  'NotificationRegistry:V',
  'AndroidAudioRecorder:V',
  'AudioFocusListener:V',
  'BluetoothScoLink:V',
  'AAudio:W',
  'AndroidRuntime:E',
  'ActivityManager:W',
]

/** Only the lines about this app, the microphone and power saving: the whole dumps are about everything on the phone. */
const QUICK_STATE = [
  'date',
  `dumpsys activity services ${APP}`,
  `cmd appops get ${APP} RECORD_AUDIO`,
  `am get-standby-bucket ${APP}`,
  `dumpsys audio | grep -E '${APP}|silenced'`,
  'dumpsys battery',
  `dumpsys deviceidle | grep -E 'mState=|mForceIdle=|mCharging=|mScreenOn=|(idle|maint): -'`,
  `dumpsys deviceidle whitelist | grep ${APP}`,
  `dumpsys power | grep -E "mWakefulness=|mIsPowered=|PARTIAL_WAKE_LOCK.*AudioIn"`,
]
const SLOW_STATE = [
  `dumpsys activity exit-info ${APP}`,
  `dumpsys package ${APP}`,
  `dumpsys batterystats ${APP}`,
  `dumpsys meminfo ${APP}`,
]

const { values: options } = parseArgs({
  options: {
    minutes: { type: 'string', default: '15' },
    apk: { type: 'string' },
    serial: { type: 'string' },
    doze: { type: 'boolean', default: false },
    out: { type: 'string', default: 'test-results' },
  },
})

const minutes = Number(options.minutes)
if (!(minutes > 0)) fail('--minutes has to be a number above 0.')

const adbPath = findAdb()
const serial = pickDevice()
const isEmulator = shell('getprop ro.kernel.qemu') === '1'
const folder = join(options.out, new Date().toISOString().slice(0, 19).replaceAll(':', '-'))
let pretendingUnplugged = false
let forcedDoze = false

process.on('SIGINT', () => {
  restorePhone()
  process.exit(130)
})

try {
  await run()
} finally {
  restorePhone()
}

async function run(): Promise<void> {
  mkdirSync(folder, { recursive: true })
  const device = `${shell('getprop ro.product.manufacturer')} ${shell('getprop ro.product.model')}, Android ${shell('getprop ro.build.version.release')} (API ${shell('getprop ro.build.version.sdk')})`
  say(`${isEmulator ? 'EMULATOR (not evidence about phones)' : 'Phone'}: ${device}`)

  if (options.apk) {
    if (!existsSync(options.apk)) fail(`There is no ${options.apk}.`)
    say('Installing…')
    adb('install', '-r', options.apk)
  }
  if (!shell(`pm list packages ${APP}`).includes(APP)) fail(`${APP} is not installed. Give --apk.`)
  if (/\bflags=\[[^\]]*\bDEBUGGABLE\b/.test(shell(`dumpsys package ${APP}`))) {
    say('WARNING: this is a development build. Its behaviour behind a locked screen proves nothing. Install a release build.')
  }

  // A known state: the app not running, the screen on, the app in front.
  shell(`am force-stop ${APP}`)
  shell('input keyevent KEYCODE_WAKEUP')
  // The system log is not cleared, only read from here on.
  const logStart = shell('date +%s.000')
  shell(`am start -n ${APP}/.MainActivity`)

  say('')
  say('ON THE PHONE: unlock it, open a match, scroll down to Voice, give the permissions if the app asks, and press "Start listening".')
  say('Leave a radio or talk playing nearby: a muted microphone looks like a quiet room.')
  await until('the microphone service', 10, () => microphoneServiceRuns(shell(`dumpsys activity services ${APP}`)))
  say(`The microphone service runs. Process ${pid()}.`)
  await sleep(5_000)

  if (/(AC|USB|Wireless|Dock) powered: true/.test(shell('dumpsys battery'))) {
    shell('dumpsys battery unplug')
    pretendingUnplugged = true
    say('The phone has power, so Android is told that it has not. Battery levels of this run mean nothing.')
  }
  save('before', shellAll(QUICK_STATE))

  shell('input keyevent KEYCODE_SLEEP')
  await sleep(3_000)
  const asleep = /mWakefulness=(Asleep|Dozing)/.test(shell('dumpsys power'))
  const locked = /isKeyguardShowing=true|mIsShowing=true|mShowingLockscreen=true/.test(shell('dumpsys window'))
  say(`Screen ${asleep ? 'off' : 'STILL ON'}, lock screen ${locked ? 'shown' : 'NOT shown (no screen lock set?)'}.`)
  if (options.doze) {
    say(`Forcing Doze: ${shell('dumpsys deviceidle force-idle')}`)
    forcedDoze = true
  }

  const pidAtLock = pid()
  say(`Waiting ${minutes} minutes from ${new Date().toLocaleTimeString()}. Do not touch the phone.`)
  await sleep(minutes * 60_000)

  // Collecting keeps a slow phone busy enough to delay audio. Gaps in the report after this time are the script's doing.
  say(`Time is up at ${shell('date +%T')} phone time. Process ${pidAtLock} then, ${pid() || 'NOT RUNNING'} now.`)
  save('after', shellAll(QUICK_STATE))
  restorePhone()
  shell('input keyevent KEYCODE_WAKEUP')

  if (pid() === pidAtLock && microphoneServiceRuns(shell(`dumpsys activity services ${APP}`))) {
    say('')
    say('ON THE PHONE: unlock it, open the app, wait TEN seconds, then press "Stop listening".')
    await until('Stop', 30, () => !microphoneServiceRuns(shell(`dumpsys activity services ${APP}`)))
    await sleep(3_000)
  } else {
    say('THE SESSION DID NOT SURVIVE. Opening the app again, so that it prints what it had saved until then.')
    shell(`am start -n ${APP}/.MainActivity`)
    await sleep(8_000)
  }
  save('stopped', shellAll([...QUICK_STATE, ...SLOW_STATE]))

  const log = adb('logcat', '-d', '-v', 'epoch', '-T', logStart, '-s', ...LOG_TAGS)
  save('logcat', log)
  const report = lastReport(log)
  if (!report) fail(`The app's report is not in the system log. Open the measurements in the app (three seconds on the word "Voice") and share them. The rest is in ${folder}.`)
  save('report', report)

  say('')
  say(`${isEmulator ? 'EMULATOR. ' : ''}While the app was in the background, by its own count:`)
  for (const line of backgroundLines(report)) say(`  ${line}`)
  say('')
  say(`What this means: docs/voice-experiments.md. Everything is in ${folder}.`)
  say('Read the files before you pass them on: they can name other apps that used the microphone.')
}

function shellAll(commands: string[]): string {
  return commands.map((command) => `######## ${command}\n${shell(command)}\n`).join('\n')
}

function restorePhone(): void {
  if (forcedDoze) shell('dumpsys deviceidle unforce')
  if (pretendingUnplugged) shell('dumpsys battery reset')
  forcedDoze = false
  pretendingUnplugged = false
}

function pid(): string {
  return shell(`pidof ${APP}`)
}

async function until(what: string, limitMinutes: number, done: () => boolean): Promise<void> {
  const end = Date.now() + limitMinutes * 60_000
  while (!done()) {
    if (Date.now() > end) fail(`Waited ${limitMinutes} minutes for ${what}.`)
    await sleep(2_000)
  }
}

function findAdb(): string {
  const home = process.env['ANDROID_HOME'] ?? process.env['ANDROID_SDK_ROOT']
  const inSdk = home && join(home, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  return inSdk && existsSync(inSdk) ? inSdk : 'adb'
}

function pickDevice(): string {
  let output: string
  try {
    output = execFileSync(adbPath, ['devices'], { encoding: 'utf8' })
  } catch {
    return fail('adb was not found. Set ANDROID_HOME to the Android SDK folder.')
  }
  const devices = parseDevices(output)
  const usable = devices.filter(({ state }) => state === 'device').map((device) => device.serial)
  if (options.serial) return usable.includes(options.serial) ? options.serial : fail(`${options.serial} is not ready.`)
  if (usable.length === 1 && usable[0]) return usable[0]
  const others = devices.filter(({ state }) => state !== 'device').map(({ state }) => state)
  return fail(
    usable.length > 1
      ? 'More than one device is connected. Choose one with --serial.'
      : `No device is ready. ${others.length > 0 ? `Found: ${others.join(', ')}. Allow USB debugging on the phone.` : 'Connect a phone with USB debugging on.'}`,
  )
}

function adb(...args: string[]): string {
  return execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

/** Never throws for a command that is missing on this Android version or that ends with an error: the text says so. */
function shell(command: string): string {
  return adb('shell', `${command} 2>&1; true`).replaceAll('\r', '').trim()
}

function save(name: string, text: string): void {
  writeFileSync(join(folder, `${name}.txt`), text)
}

function say(text: string): void {
  console.log(text)
}

function fail(message: string): never {
  console.error(message)
  if (serial !== undefined) restorePhone()
  process.exit(1)
}
