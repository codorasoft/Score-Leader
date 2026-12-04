# Testing on real phones

**Status: not run.** No build of this app has been installed on a phone or a simulator. Fill in the results at the end.

## Build it

Run everything in `apps/mobile`, after `npm ci`. Set `EXPO_NO_TELEMETRY=1` if you do not want Expo's usage statistics.

**Test a release build for every locked-screen result.** A development build loads its code from Metro on your computer, keeps a network connection
and developer tools open, and runs slower JS. How it behaves behind a locked screen says little about the real app. The report's first lines say which build it was.

### Android (Windows, macOS or Linux)

You need Android Studio with Android SDK Platform 37.0 and the build tools, JDK 17, `ANDROID_HOME` set, and a phone with USB debugging
(see [Expo's guide](https://docs.expo.dev/get-started/set-up-your-environment/?mode=development-build&platform=android&buildEnv=local)).

```sh
npm run android             # development build, for working on the app
npm run android:release     # release build, for the results
```

Either command generates `android/`, builds, and installs. The generated project signs its release build with the debug key, which is fine for testing and not for a store.
The first build needs the internet.

On Windows, build from a short path such as `C:\src\sl`. The native build makes very long file names, and a deep folder can go over the Windows limit.
The audio library also expects Git at `C:\Program Files\Git`.

### iPhone

You need **a Mac** with Xcode 26.4 or later, CocoaPods and an Apple account. The free account works for a test on your own phone and the app
stops opening after a week. TestFlight and stores need the paid Apple Developer Program. Without a Mac the only way is a cloud build such as EAS, which needs the paid account too.

```sh
npx expo run:ios --device                           # development build
npx expo run:ios --device --configuration Release   # release build, for the results
```

Set the signing team in Xcode the first time, and replace `com.example.voicepoc` in `app.json` with an identifier of your own.

## How to run one test

1. Note the phone, the system version, the battery level and the battery-saver setting. Unplug it: charging switches off some power saving.
2. Open the app, press "Ask for permission", then Start. Check that the banner says "MICROPHONE ON, audio is arriving", and on Android that the notification is there.
3. Keep some sound going, such as a radio or talk on another device about two metres away. Otherwise a muted microphone is hard to tell from a quiet room.
4. Do what the test says. Write down the time of each step.
5. Unlock, open the app, and **wait ten seconds before anything else**. The app needs five of them to decide whether missing audio was lost or only late.
6. Press Stop, then "Share diagnostics", and keep the text with the result.

If the app is gone or says "No session since the app started", it was killed. That is a result too: write it down with the time "App process started".

## What to read

| In the report | Question |
| --- | --- |
| `Audio received … % of the time` | Did all the audio arrive? |
| By app state, the `background` line | What happened while it was locked: share of the time, longest quiet, zeros |
| `JS timer` there | Did JS timers run? On Android they are expected to stop. That alone is not a failure |
| Gaps | Late but complete (JS was held up) or missing (capture stopped) |
| By minute | When exactly it went wrong. A missing minute means no JS ran at all |
| `Zero-only callbacks` | The system muted the microphone |
| `Wall clock … monotonic clock` | Did an Android phone put its CPU to sleep? |
| Log | App states, interruptions, route changes, and the kind of input |

## What counts as a pass

Proposed limits, to agree on before testing. They apply to the `background` time of a **release** build.

| | Pass | Fail |
| --- | --- | --- |
| Audio received | 99% or more of the time | under 95% |
| Longest quiet | 2 s or less | over 10 s |
| Zero-only callbacks while there was sound | none | any run over 2 s |
| Session | Still running until Stop | Ended or killed by itself |
| Visible | Android notification there the whole time; iPhone microphone indicator on | Recording with nothing to show it |
| After Stop | Notification and the system's microphone indicator gone within a few seconds | Either stays |

Between the two columns: repeat the test and look at the minutes. A gap during a phone call is expected; the question there is whether audio comes back, and how soon.

**The whole question is answered "yes" only if** tests 5 and 6 pass three times in a row on a release build, on at least one iPhone, one Pixel or other plain Android, and one Samsung or Xiaomi.

## Test matrix

| # | Test | Steps | Look for |
| --- | --- | --- | --- |
| 1 | Screen on | 5 min with the app open | The baseline: 100%, no gaps. If this fails, stop here |
| 2 | Locked, 1 min | Lock with the side button | Any gap at the moment of locking |
| 3 | Locked, 5 min | | |
| 4 | Locked, 15 min | Phone lying still | Android may go into Doze |
| 5 | Locked, 45+ min | One half of a match, in a pocket | The main result |
| 6 | Whole match | 90 to 120 min, locked and unlocked as a coach would | The main result, and how much battery it took |
| 7 | Switch apps | 5 min in the browser, camera and a chat app, then back | Zeros when another app uses the microphone |
| 8 | Battery saver | Test 4 with battery saver / Low Power Mode on | |
| 9 | Forced Doze (Android) | Locked, then `adb shell dumpsys deviceidle force-idle`; later `unforce` and `adb shell dumpsys battery reset` | |
| 10 | Phone maker's battery killer | Test 5 on Samsung, Xiaomi, Oppo or Huawei with default settings, then with the app set to "unrestricted" | Whether the setting makes the difference |
| 11 | Phone call, not answered | Locked, let it ring out | Does audio come back, and when? |
| 12 | Phone call, answered | Talk for 1 min, hang up, stay locked for 5 min | Same. iPhone: does it come back **before** unlocking? |
| 13 | Siri / Assistant | Start it by voice or button while locked | Same |
| 14 | Another recorder | Voice Memos or a voice message in a chat app for 30 s | Zeros or a gap, and then recovery |
| 15 | Alarm or timer | Let it ring behind the lock screen | Same |
| 16 | Bluetooth headset connects | Connect while locked and recording | The input in the log (`Bluetooth SCO` or `BluetoothHFP`), gaps, what happens to music |
| 17 | Bluetooth headset disconnects | Switch it off while locked | Does it go back to the built-in microphone? |
| 18 | Permission refused | Refuse once, then again | Start stays disabled; after the last refusal the app offers the settings |
| 19 | Permission taken away | While recording, turn the microphone off in the settings | The app is ended or stops; no notification left over |
| 20 | Notification buttons (Android) | Pause, Resume, Stop, all from the lock screen; then swipe it away | The app follows; a swiped notification comes back |
| 21 | Force-quit | Swipe the app away while recording | Recording stops; notification and microphone indicator disappear |
| 22 | Double taps | Start and Stop quickly, many times; Stop right after Start | Never a microphone indicator while the app says "Microphone off" |
| 23 | Microphone switch in quick settings (Android 12+) | Turn it off and on while recording | Zeros, then sound again |

For Android it helps to save the system log of a failed test, because the audio library reports some failures only there:
`adb logcat -d -s CentralizedForegroundService ForegroundServiceManager NotificationRegistry AndroidAudioRecorder AAudio`.

## Results

**Not run.** Copy a row for every run. Leave nothing out, least of all the failures.

| Date | # | Phone and system | Build | Battery saver | Audio % in background | Longest quiet | Zeros | Timers ran | Pass / fail | Notes, diagnostics file |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| not run | | | | | | | | | | |
