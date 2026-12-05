> **Kept from the voice POC** (`apps/mobile/docs/findings.md` at commit `01af935`, pull request #91), word for word below this box. The paths in it are the POC's. In this app `src/engine`, `src/session` and
> `src/diagnostics` are in `src/voice`. What comes next is in [voice-experiments.md](../voice-experiments.md).

# Findings: continuous microphone capture with Expo

Read on 2026-12-04 from the published packages and official documentation. Later the same day the Android release build was used on an
emulator and, for a few runs, on one phone. Nothing was run on an iPhone. Each claim is marked:

- **Fact**: read in the source or documentation named beside it.
- **Inference**: follows from facts, but nobody has seen it happen.
- **Emulator**: seen with the release build on an Android 16 emulator (Google's image, x86_64). It shows what plain Android does. It cannot show what a phone
  maker changed, real power saving, real audio hardware or Bluetooth. The numbers are in the [test plan](device-test-plan.md#what-the-emulator-showed).
- **Phone**: seen with the same release build on one Samsung Galaxy A23 (Android 14, One UI 6.1). One phone is not "Samsung", and not "Android".
- **Unknown**: only a phone can answer it, or more phones.

Paths starting with `RNAA` are in `node_modules/react-native-audio-api` (1.0.2), `EA` in the npm package `expo-audio` (58.0.12, not
installed here), `RN` in `node_modules/react-native` (0.88.1).

## Short answer

Use **react-native-audio-api**. From reading its source, it has every native piece this test needs: PCM buffers without a file, an
Android microphone foreground service with a notification, the iOS background mode, interruption and route events.

**On one Android phone it did the job:** 2 hours and then almost 5 hours with the phone left alone and locked, all the audio in JS, no gap. See the [results](device-test-plan.md#results).
Twenty minutes with battery saver on and a timer ringing went as well, and so did four minutes behind a video app and the browser. Calls, Bluetooth, other phones and
everything on an iPhone are open.

**No Kotlin or Swift of our own is needed to run the experiment.** Whether some is needed for the product is **unknown**, and it depends on
the device results. The most likely reasons are listed [below](#are-kotlin-or-swift-modules-needed).

## The two libraries

| | react-native-audio-api 1.0.2 | expo-audio 58.0.12 |
| --- | --- | --- |
| PCM buffers to JS | Yes: `AudioRecorder.onAudioReady`, float32, any rate and size asked for (RNAA `src/core/AudioRecorder.ts`) | Yes: `AudioStream` / `useAudioStream`, float32 or int16 (EA `AudioStream.kt`, `AudioStream.swift`) |
| Level | Computed from the samples | `AudioStream`: from the samples. `AudioRecorder`: built-in metering |
| Callback rhythm | Asked for by us: 1600 frames at 16 kHz = 100 ms. Resampled on a worker thread (RNAA `AudioRecorderCallback.cpp`) | Fixed at about 100 ms (EA `DEFAULT_BUFFER_DURATION_MS`, `targetSampleRate * 0.1`) |
| Needs a file | No. Only `enableFileOutput()` creates one, and this app never calls it | `AudioStream`: no. `AudioRecorder`: **yes**, always (`setOutputFile` in `AudioRecorder.kt`, `AVAudioRecorder(url:)` in `AudioUtils.swift`) |
| Android foreground service | `RecordingNotificationManager.show()` starts a service of type `microphone` for any recording (RNAA `CentralizedForegroundService.kt`) | **Only for `AudioRecorder`**, the one that writes a file. `AudioRecordingService.registerRecorder()` takes an `AudioRecorder`; `AudioStream.kt` never touches the service |
| Interruption events in JS | Yes, `interruption` and `duck`. On Android only while holding audio focus | No. On iOS the module pauses its players and recorders by itself; it does not restart an `AudioStream` |
| Route events in JS | Yes, `routeChange` with a reason, plus `getDevicesInfo()` | No. `getCurrentInput()` exists on `AudioRecorder` only |
| When Android loses the input | Reopens the stream on a disconnect (RNAA `AndroidAudioRecorder.cpp`, `onErrorAfterClose`) | The read loop ignores error results and keeps looping; JS is told nothing (EA `AudioStream.kt`, `readAndEmit`) |
| Permissions and plugin | Plugin takes the list; here `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, service type `microphone`, iOS `audio` mode and microphone text | Same set through `enableBackgroundRecording: true`; its playback service has to be switched off with `enableBackgroundPlayback: false` |
| React Native 0.88, New Architecture | 1.0.x supports 0.76 to 0.88 on the New Architecture ([table](https://docs.swmansion.com/react-native-audio-api/docs/other/compatibility)) | Part of SDK 58 |

### Why expo-audio is not included as a second engine

Its file-free API has no foreground service on Android, so behind a locked screen it would fail for a reason we already know: Android 9 and
later hand silence to an app with neither a visible screen nor a foreground service
([Android](https://developer.android.com/media/platform/sharing-audio-input)). Its background-capable API writes a file of the whole match, which this
test must not do. Running its stream under the other library's service would test a mixture nobody would ship.

It is also not free to add. On iOS both libraries react to the same app-wide `AVAudioSession`: expo-audio's module activates the session
when an interruption ends, whoever was using it (EA `AudioModule.swift`, `handleInterruptionEnded`). That would disturb the very thing being
measured. The interface in `src/engine/types.ts` is there in case this changes.

## What happens behind a locked screen

### Android

- **Fact.** A `microphone` foreground service has to be started while the app is on screen. From the background Android 14+ throws a
  `SecurityException` ([rules](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)). So the service starts on
  the Start button, before the microphone opens, and the app refuses to start in the background.
- **Fact.** The service type page gives time limits for other types (`mediaProcessing`, `shortService`) and none for `microphone`; it may not be
  started at boot ([types](https://developer.android.com/develop/background-work/services/fgs/service-types)). The app targets API 36; no new rule for microphone
  services was found in the change lists for Android 15 ([list](https://developer.android.com/about/versions/15/behavior-changes-15)) and
  16 ([list](https://developer.android.com/about/versions/16/behavior-changes-16)).
- **Fact.** Asking for audio focus is limited too. Since Android 15 the app has to be on top or run a foreground service, and Android 17 limits background audio
  further, with exceptions for services started while the app was visible
  ([Android 17](https://developer.android.com/about/versions/17/changes/bg-audio)). This app asks for focus once, on the Start button.
- **Fact.** The service is `START_NOT_STICKY` (RNAA `CentralizedForegroundService.kt`): if Android kills the process, nothing comes back by itself.
- **Fact.** In Android's own source the capture thread holds a wake lock (`RecordThread::threadLoop` in AudioFlinger `Threads.cpp`, android16-release), and
  Doze does not disable wake locks of an app that runs a foreground service (`setWakeLockDisabledStateLocked` in `PowerManagerService.java`). The public
  [Doze page](https://developer.android.com/training/monitoring-device-state/doze-standby) only says that wake locks are ignored.
  **Emulator:** `dumpsys power` shows the wake lock `AudioIn` held in the app's name for as long as the microphone is open, also in forced Doze.
  **Phone:** the same wake lock, and the two clocks stayed together for 2 hours, so the CPU did not sleep. The phone went into deep Doze by itself, and the audio went on.
  With battery saver on it was in deep Doze within about two minutes, and the audio went on just the same.
  **Unknown:** what other phone makers changed, and what Samsung does on other models or after days of use.
- **Fact. JS timers stop.** React Native pauses `setTimeout` and `setInterval` when the activity pauses, unless a headless JS task is running
  (RN `JavaTimerManager.kt`, `onHostPause`). So "JS timer ran 0 times" in the background is expected on Android and is not a failure of the audio.
  **Emulator:** exactly that, 0 times in every stretch of background, behind the lock screen and under the share sheet alike.
  **Phone:** 0 of 7421 times.
- **Fact.** Audio callbacks do not use those timers. They are queued on the JS thread directly (RNAA `AudioEventHandlerRegistry.cpp`, `invokeAsync`).
  **Emulator:** they arrive while timers are stopped and the phone is locked. **Phone:** the same, 600 of them in every minute for 2 hours, never more than 0.1 s apart.
- **Fact.** If the service fails to start, the library writes that to logcat only. JS can ask whether the notification is up, not whether the service is.

### iOS

- **Fact.** Recording goes on behind the lock screen when the app has the `audio` background mode
  ([`record`](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/record)). This is Apple's documented route; there is
  no service or notification to add. iOS shows its own microphone indicator.
- **Fact.** The category is `playAndRecord` with `mixWithOthers`, `defaultToSpeaker` and `allowBluetoothHFP`. `record` silences nearly everything on the phone
  and cannot mix. A maintainer of the library reports that iOS can refuse to give a non-mixing session back to a locked app after Siri, and that
  mixing is one way around it ([issue 1209](https://github.com/software-mansion/react-native-audio-api/issues/1209)).
  **Unknown:** whether it helps here.
- **Fact.** JS timers are moved to an `NSTimer` in the background (RN `RCTTiming.mm`, `appDidMoveToBackground`), so they can run as long as the app does.
- **Unknown.** How evenly JS gets its callbacks while locked, and whether iOS ends the app over memory or CPU use during 90 minutes.

## What the app can tell apart

| Seen in the report | Means |
| --- | --- |
| Callbacks all through "background", no zeros, audio close to 100% | Capture went on and JS got it |
| A long gap, "arrived late but is complete" | Capture went on natively; JS was held up and got everything at once |
| A long gap, "audio is missing" | Capture stopped, or the library threw the audio away before JS |
| Callbacks arrive but are ALL ZEROS | The microphone is open and the system is muting it. Android does this for calls, for another recording app, and without a foreground service |
| No callbacks and no timers, then both | JS did not run at all: suspended or frozen |
| Wall clock far ahead of the monotonic clock (Android) | The CPU slept. `performance.now()` is `steady_clock` (RN `ReactCommon/react/timing/primitives.h`), which does not advance in deep sleep |
| "App process started" later than the test, or the app says that the last session ended without Stop | The app was killed. The numbers saved until then are at the end of the report. `adb shell dumpsys activity exit-info com.example.voicepoc` gives Android's reason |

A lost callback cannot be found from the library's own timestamps: `when` is the number of frames handed out so far, not a capture time (RNAA
`AudioRecorderCallback.cpp`, `framesEmitted_`). That is why the app compares total audio with the clock.

## Interruptions

| What | Android | iOS |
| --- | --- | --- |
| How it shows | As `interruption` / `duck` events when audio focus is lost, and as zeros in the audio. The call always gets the microphone ([rules](https://developer.android.com/media/platform/sharing-audio-input)) | As an `interruption` event, then no callbacks until the session is back |
| Who resumes | Nothing was stopped, so there is nothing to resume | The library restarts recording when the interruption ends, and tries again when the app comes to the front (RNAA `SystemNotificationManager.mm`) |
| Cost | Focus is what makes other apps' music quieter. The library offers no other way to hear about interruptions | None |
| Weak point | When another app starts music, focus is gone for good: the interruption never "ends" while audio still arrives, and a later call sends no event. **Phone:** exactly that, behind a video. A timer that rings only borrows the focus, and its end did come. So did the end of two short interruptions of unknown cause in the long run. The banner therefore leaves the interruption out while audio arrives. Trust the audio numbers, not this flag | "Ended" does not always come |

Not exposed to JS by the library, and not found in its source:

- **Android `isClientSilenced()`**, the system's own answer to "are you being muted, and since when". The app infers it from zeros.
  Requested upstream in [issue 1388](https://github.com/software-mansion/react-native-audio-api/issues/1388), open.
- **Who interrupted**: a call, Siri, an alarm and another app look alike.
- **iOS `setPrefersNoInterruptionsFromSystemAlerts`**, which stops a ringing call that is not answered from interrupting
  ([Apple](https://developer.apple.com/documentation/avfaudio/avaudiosession/setprefersnointerruptionsfromsystemalerts(_:))).
- **iOS 27's new session notifications.** Apple deprecates the interruption notification the library uses, partly because its "ended" may never come
  ([Apple](https://developer.apple.com/documentation/avfaudio/handling-audio-interruptions)).
- **A failed restart on iOS.** When the audio hardware changes and the engine cannot restart, a recorder-only app gets a line in the device log and no JS
  event (RNAA `AudioEngine.mm`, `resumeAfterRebuild` and `notifyOutputRecoveryFailed`, which only tells players). The app notices because audio stops arriving.
- **Permission taken away while recording.** Android ends the app's process
  ([Android](https://developer.android.com/training/permissions/requesting#app-process-terminates)), so there is no event. **Emulator:** the process was gone at once with the
  reason "permissions revoked", notification and microphone indicator too, and the saved report was there at the next start.
  **Inference:** iOS does the same when the switch in Settings is changed. The app also checks again whenever it comes back to the front.

## Routes and Bluetooth

- The log shows the kind of the current input after every route change, every input that could be used, and the outputs: the one in use on iOS, all connected ones on
  Android, where the library does not say which is in use. On Android the library names the input only while recording.
  Names of devices are left out of the report on purpose, because a headset is often named after its owner.
- **Fact.** A Bluetooth headset has two modes. A2DP is good stereo sound, output only
  ([Apple](https://developer.apple.com/documentation/avfaudio/avaudiosession/categoryoptions-swift.struct/allowbluetootha2dp)). HFP is the call mode with a
  microphone. The library's own comment on using it: "its mic is call quality and costs the headset its playback quality" (RNAA `AudioInputRouter.kt`).
- **Fact.** On Android the library picks a connected USB, wired or Bluetooth headset by itself, Bluetooth last, and moves a running recording to one that connects
  later (RNAA `AudioInputRouter.kt`, `automaticInputTypes`). There is no switch to turn this off; the app could choose the built-in microphone with `setInputDevice()`.
- **Fact.** On iOS `allowBluetoothHFP` makes the headset's microphone available, and the system chooses. Without that option the phone's own microphone is used.
- **Fact.** That list does not have Bluetooth LE Audio headsets (`TYPE_BLE_HEADSET`). With one connected, the library leaves the choice to Android.
- **Fact.** The report does not have the sample rate of the hardware or the state of the Bluetooth link. `dumpsys audio` has the first, and the script saves it. The library
  writes the second to the system log (`BluetoothScoLink`): "did not come up in time" means that recording went on with another microphone.
- **Unknown.** All of this comes from reading source. An emulator has no Bluetooth headset.
- **Inference.** For a coach with earphones in, this is the wrong default: the phone's music drops to call quality. Worth deciding once there are results.

## Known trouble upstream

- [Issue 1416](https://github.com/software-mansion/react-native-audio-api/issues/1416), open: on Samsung phones, with a second app or SDK recording, the recorder can reopen its
  input hundreds of times a minute and deliver nothing, without an error. This app would show "NO AUDIO is arriving".
  The reporter's way around it is `androidInputPreset: 'generic'`.
- [Issue 1209](https://github.com/software-mansion/react-native-audio-api/issues/1209), open: on iOS a Bluetooth change behind the lock screen can end capture without telling JS.
- [Issue 1299](https://github.com/software-mansion/react-native-audio-api/issues/1299), closed: up to 0.14% of the audio was lost while resampling, with nothing to see in JS.
  Version 1.0 resamples with other code. The audio total would show it if it were still there.
- The pause button in the Android notification cannot be removed, so the app has a "paused" state. While paused the notification still says that the app is using the microphone. **Emulator:** Android
  does not count it as using the microphone then.
- The first native build downloads the library's codec binaries from its GitHub releases (RNAA `scripts/download-prebuilt-binaries.sh`). FFmpeg is off by default and stays off.

## Are Kotlin or Swift modules needed?

**For this experiment: no.** Capture, the service, the notification, the background mode, permissions, events and routes are all covered by the library
and its config plugin.

**For the product: unknown until phones have been tested.** These are the gaps that would force native code, and the result that would show each one:

| Gap | What on a device would show it | Then |
| --- | --- | --- |
| JS does not get audio evenly while locked | Release build, locked 45+ minutes: gaps that "arrived late but is complete", or JS not running, while the notification is still up | Process audio natively (Kotlin and Swift, or the C++ extension API the library publishes) and give JS only results |
| Capture does not survive on iOS after a call or a Bluetooth change | No audio after the interruption ended, with the phone still locked | First try a fix upstream. Otherwise a Swift module that owns the session and its recovery |
| The Android service does not start or does not last | No notification, or zeros soon after locking, and the reason only in logcat | A Kotlin service of our own that reports failures. If the phone maker killed the app, code does not help: the user has to change a battery setting |
| The app has to know that it is muted, not guess | Zeros that cannot be told from a really silent room, or wrong alarms | A small Kotlin module around `AudioRecordingCallback`, or upstream issue 1388 |
| Work without a screen: timers, retries, uploads | Already known from source: JS timers stop on Android behind the lock screen | Drive the work from audio callbacks, use a headless task, or go native |
| Speech recognition on the phone during the match | Not part of this test | Very likely a native library. A separate decision |

**So far:** on one Android phone none of these gaps showed in two long runs of 2 and almost 5 hours, with battery saver, behind a timer or behind other apps, so nothing calls for native code yet.

**Inference:** if the locked-screen tests pass, the first version can stay in TypeScript, and Android's `isClientSilenced` is the first native addition worth having.
If they fail, the second column says which side to build natively. Writing both modules now would be work without evidence.
