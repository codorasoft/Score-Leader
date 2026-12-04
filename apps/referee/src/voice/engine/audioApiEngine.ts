import { Platform } from 'react-native'
import {
  AudioManager,
  AudioRecorder,
  RecordingNotificationManager,
  type AudioEventSubscription,
} from 'react-native-audio-api'
import { messageOf } from '../session/voiceSession.ts'
import type { CaptureEngine, EngineHandlers } from './types.ts'

/** What speech recognisers usually want, in pieces of 100 ms. The library resamples from the hardware rate. */
const SAMPLE_RATE = 16_000
const FRAMES_PER_CALLBACK = 1_600

/** Android's recording notification, in the language of the app. */
export interface NotificationText {
  title: string
  text: string
  pause: string
  resume: string
  stop: string
}

/**
 * react-native-audio-api. File output is never enabled, so the library writes no audio to disk:
 * its recorder hands PCM buffers to JS and nothing else.
 */
export class AudioApiEngine implements CaptureEngine {
  readonly name = 'react-native-audio-api'
  private recorder: AudioRecorder | null = null
  private subscriptions: AudioEventSubscription[] = []
  private readonly notification: () => NotificationText

  constructor(notification: () => NotificationText) {
    this.notification = notification
  }

  async start(handlers: EngineHandlers): Promise<void> {
    const recorder = (this.recorder ??= new AudioRecorder())
    try {
      this.listen(recorder, handlers)
      AudioManager.setSystemOptions({
        ios: {
          // Not 'record': that silences the whole phone and cannot mix. Mixing matters here, because
          // iOS refuses to give a non-mixing session back to a locked app after an interruption.
          category: 'playAndRecord',
          mode: 'default',
          options: ['mixWithOthers', 'defaultToSpeaker', 'allowBluetoothHFP'],
        },
      })
      // On Android the library only hears about interruptions while it holds audio focus. This is
      // the mildest kind: other apps' music gets quieter instead of stopping.
      AudioManager.observeAudioInterruptions(Platform.OS === 'android' ? 'gainTransientMayDuck' : true)
      if (Platform.OS === 'android') await this.showNotification()

      const result = await recorder.start()
      if (result.status === 'error') throw new Error(result.message)
    } catch (error) {
      await this.stop().catch(() => undefined)
      throw error
    }
  }

  async stop(): Promise<void> {
    const recorder = this.recorder
    const failures: string[] = []
    const step = async (name: string, run: () => unknown): Promise<void> => {
      try {
        await run()
      } catch (error) {
        failures.push(`${name}: ${messageOf(error)}`)
      }
    }

    // The microphone first. Every later step still runs when an earlier one fails. The recorder is
    // told to stop even when it looks stopped: while Android moves it to another input it has no
    // stream for a moment, and would open a new one afterwards. "Not recording" is no failure then.
    if (recorder) {
      await step('recorder', async () => {
        const result = await recorder.stop()
        if (result.status === 'error' && this.isHoldingMicrophone()) throw new Error(result.message)
      })
    }
    if (recorder) {
      await step('audio callback', () => recorder.clearOnAudioReady())
      await step('error callback', () => recorder.clearOnError())
    }
    for (const subscription of this.subscriptions) await step('listener', () => subscription.remove())
    this.subscriptions = []
    if (Platform.OS === 'android') await step('notification', () => RecordingNotificationManager.hide())
    await step('interruptions', () => AudioManager.observeAudioInterruptions(false))
    if (Platform.OS === 'ios') await step('audio session', () => AudioManager.setAudioSessionActivity(false))

    if (failures.length > 0) throw new Error(failures.join('; '))
  }

  isHoldingMicrophone(): boolean {
    return this.recorder !== null && (this.recorder.isRecording() || this.recorder.isPaused())
  }

  async describeState(): Promise<string> {
    const recorder = this.recorder
    const native = recorder?.isRecording() ? 'recording' : recorder?.isPaused() ? 'paused' : 'not recording'
    const devices = await AudioManager.getDevicesInfo()
    const kinds = (list: { category: string }[]): string => list.map((item) => item.category).join(', ') || 'none'
    const parts = [
      `native recorder: ${native}`,
      `input: ${kinds(devices.currentInputs)}`,
      `available inputs: ${kinds(devices.availableInputs)}`,
    ]
    if (Platform.OS === 'ios') parts.push(`output: ${kinds(devices.currentOutputs)}`)
    else {
      // Android does not say which output is in use. The list still shows whether a headset is there and in which mode.
      parts.push(`available outputs: ${kinds(devices.availableOutputs)}`)
      parts.push(`notification: ${(await RecordingNotificationManager.isActive()) ? 'shown' : 'not shown'}`)
    }
    return parts.join('; ')
  }

  private listen(recorder: AudioRecorder, handlers: EngineHandlers): void {
    const ready = recorder.onAudioReady(
      { sampleRate: SAMPLE_RATE, bufferLength: FRAMES_PER_CALLBACK, channelCount: 1 },
      ({ buffer }) => {
        // The library calls this from outside: an error that got out of here would close the app
        try {
          handlers.onAudio({ samples: buffer.getChannelData(0), sampleRate: buffer.sampleRate })
        } catch (error) {
          handlers.onEvent({ type: 'error', message: `reading a buffer: ${messageOf(error)}` })
        }
      },
    )
    if (ready.status === 'error') throw new Error(ready.message)
    recorder.onError(({ message }) => handlers.onEvent({ type: 'error', message }))

    this.subscriptions = [
      AudioManager.addSystemEventListener('interruption', ({ type, shouldResume }) =>
        handlers.onEvent({ type: 'interruption', phase: type, shouldResume }),
      ),
      AudioManager.addSystemEventListener('duck', () => handlers.onEvent({ type: 'duck' })),
      AudioManager.addSystemEventListener('routeChange', ({ reason }) => handlers.onEvent({ type: 'route', reason })),
    ]
    if (Platform.OS === 'android') {
      const actions = {
        recordingNotificationPause: 'pause',
        recordingNotificationResume: 'resume',
        recordingNotificationStop: 'stop',
      } as const
      for (const name of Object.keys(actions) as (keyof typeof actions)[]) {
        this.subscriptions.push(
          RecordingNotificationManager.addEventListener(name, () =>
            handlers.onEvent({ type: 'notification', action: actions[name] }),
          ),
        )
      }
    }
  }

  /** Starts the microphone foreground service too, so it has to happen before the recorder opens. */
  private async showNotification(): Promise<void> {
    const { title, text, pause, resume, stop } = this.notification()
    await RecordingNotificationManager.show({
      title,
      contentText: text,
      pauseActionTitle: pause,
      resumeActionTitle: resume,
      stopActionTitle: stop,
      showStopAction: true,
      usesChronometer: true,
      dismissible: false,
    })
    // show() resolves even when building it failed; this is the only answer the library gives to JS.
    if (!(await RecordingNotificationManager.isActive())) {
      throw new Error('the recording notification could not be shown')
    }
  }
}
