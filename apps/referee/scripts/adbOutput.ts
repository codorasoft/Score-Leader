/** Reading what adb prints, apart from the script so that it can be tested without a phone. */
import { REPORT_TITLE } from '../src/voice/diagnostics/report.ts'

export interface AdbDevice {
  serial: string
  /** "device" is the only state that can be used; others are "unauthorized" and "offline". */
  state: string
}

export function parseDevices(output: string): AdbDevice[] {
  return [...output.matchAll(/^(\S+)\t(\w+)/gm)].map(([, serial = '', state = '']) => ({ serial, state }))
}

/** ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE */
const MICROPHONE_TYPE = 0x80

/** From `dumpsys activity services <app>`: a foreground service of the microphone type. */
export function microphoneServiceRuns(dump: string): boolean {
  const type = /isForeground=true.*\btypes=(?:0x)?([0-9a-f]+)/i.exec(dump)?.[1]
  return type !== undefined && (Number.parseInt(type, 16) & MICROPHONE_TYPE) !== 0
}


/** The app prints its report line by line. Null when the log holds none. */
export function lastReport(log: string): string | null {
  const lines = log.split(/\r?\n/).flatMap((line) => {
    const at = line.indexOf('[report] ')
    return at === -1 ? [] : [line.slice(at + '[report] '.length)]
  })
  const start = lines.findLastIndex((line) => line === REPORT_TITLE)
  return start === -1 ? null : lines.slice(start).join('\n')
}

/** Which session, the totals, and every stretch of time in the background. */
export function backgroundLines(report: string): string[] {
  return report
    .split('\n')
    .filter((line) => /^== Session|^Audio received|^Wall clock|^\d\d:\d\d:\d\d background for/.test(line))
}
