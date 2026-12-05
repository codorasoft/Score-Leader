> **Kept from the voice POC** (`apps/mobile/docs/device-test-plan.md` at commit `01af935`, pull request #91), word for word below this box. **Every result in it belongs to the POC's build and not to this app.**
> The tests that count now, and what has to be repeated, are in [voice-experiments.md](../voice-experiments.md).

# Testing on real phones

**Status: started.** One phone, a Samsung Galaxy A23, passed every [run](#results) it was given: two long ones behind the locked screen, one with battery saver and a timer, one behind other apps.
Most of the matrix is not run, and nothing on an iPhone, so the question of this plan is **not answered yet**. The release build was also used on an Android emulator, with [these results](#what-the-emulator-showed). They do not count towards a pass.

## Build it

Run everything in `apps/mobile`, after `npm ci`. Set `EXPO_NO_TELEMETRY=1` if you do not want Expo's usage statistics.

**Test a release build for every locked-screen result.** A development build loads its code from Metro on your computer, keeps a network connection
and developer tools open, and runs slower JS. How it behaves behind a locked screen says little about the real app. The report's first lines say which build it was.

### Android

What it needs, as built on Windows 11 on 2026-12-04:

| | Version | Where it comes from |
| --- | --- | --- |
| Node | 22.18 or later (24.15 was used) | |
| JDK | 17 or later (Temurin 21 was used). The one inside Android Studio (`jbr`) is 21 too | `JAVA_HOME` |
| Android SDK folder | `platform-tools`, and the licence `android-sdk-license` accepted, which Android Studio asks for when it installs the SDK | `ANDROID_HOME` |
| SDK Platform 37.0, Build-Tools 37.0.0 | about 290 MB | Gradle installs them by itself under that licence |
| NDK 27.1.12297006, CMake 3.22.1 | about 2 GB | Same. They were already there in this build |
| Gradle 9.4.1, Android Gradle Plugin 9.2.1 | | Come with the generated project |
| Git for Windows | In `C:\Program Files\Git`. The audio library has that path written into its build | |
| Internet | The first build downloads Gradle, Maven packages, and the audio library's codec binaries from its GitHub releases | |

The SDK command-line tools (`sdkmanager`) are not needed.

**On Windows, build in a short path.** The native build makes very long file names. The builds here ran in a copy of this folder at `E:\slv\app`;
a deep path was not tried. In PowerShell, with your own paths in the first lines:

```powershell
$env:ANDROID_HOME = "E:\Android\Sdk"
$env:GRADLE_USER_HOME = "E:\gradle-home"      # optional: about 5 GB of downloads, by default in your user folder on C:
$env:EXPO_NO_TELEMETRY = "1"
robocopy . E:\slv\app /MIR /XD node_modules android ios .expo dist test-results   # /MIR empties the target folder first
cd E:\slv\app
npm ci
npx expo prebuild --platform android --no-install
cd android
.\gradlew app:assembleRelease "-PreactNativeArchitectures=arm64-v8a" "-Dorg.gradle.jvmargs=-Xmx2g -XX:MaxMetaspaceSize=1g"
.\gradlew --stop
```

The APK is `android\app\build\outputs\apk\release\app-release.apk`. With the metaspace limit of the generated project (512 MB) the build succeeds too, but Gradle
warns that it is running out. `arm64-v8a` is what phones need. Add `,x86_64` for an emulator on a PC. Without the option Gradle builds four kinds, which takes about twice as long.

Install it on a phone with USB debugging on:

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices                 # exactly one line that ends in "device"
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r android\app\build\outputs\apk\release\app-release.apk
```

Or copy the APK to the phone and open it there. Android then asks to allow installing from that app.

The release build is signed with the debug key that Expo's template brings along. That is fine for testing and not for a store. An app signed with another key has to be uninstalled first.

With a short path and a phone connected, `npm run android:release` does all of this in one step, and `npm run android` does it for a development build.
The development build was compiled (`app:assembleDebug`) and started on the emulator.

### iPhone

**It compiles, and that is all that is known.** On 2026-12-04 the release configuration was built for the simulator, without signing, on GitHub's `macos-26` runner: Xcode 26.6,
iOS 26.5 SDK, CocoaPods 1.17.0, Expo's generated project without a change of ours. The [workflow](#what-github-builds) repeats it. Nothing was installed or started, on an iPhone or in a simulator, so this
says nothing about the microphone, the lock screen or interruptions.

- `Info.plist` of the built app has the background mode `audio` and no other, and the microphone text. There are no entitlements.
- Minimum iOS is 16.4, from Expo's template. The audio library asks for 14.0.
- The template has the scene life cycle that apps built with Xcode 27 need.
- The audio library comes without a privacy manifest. That matters for a store, not for a test on your own phone.
- Not compiled: the development build, and the build for a real iPhone, which needs signing.

There are three ways to go on. Prices and limits were read on the official pages on 2026-12-04.

| Way | Needs | Gives | Limits |
| --- | --- | --- | --- |
| **A Mac and a free Apple account** | macOS with Xcode 26.4 or later ([Expo's table](https://docs.expo.dev/versions/latest/)), CocoaPods, an iPhone with iOS 16.4 or later | A release build on your own iPhone, enough for every test below. The background mode is [open to free accounts](https://developer.apple.com/help/account/reference/supported-capabilities-ios/) | The app stops opening after 7 days and has to be installed again; 3 devices, 3 apps on a device, 10 app IDs ([Apple](https://developer.apple.com/support/compare-memberships/)) |
| **EAS, without a Mac** | An Expo account and the paid Apple Developer Program, [99 USD a year](https://developer.apple.com/programs/whats-included/). The iPhone's identifier has to be registered | The same on a registered iPhone | Free plan: 15 iOS builds a month, low priority, 45 minutes each ([Expo](https://expo.dev/pricing)). The source is uploaded to Expo |
| **Only compile, on GitHub's macOS runner** | Nothing: standard runners are [free for public repositories](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). **Done**, see [below](#what-github-builds) | The answer to "does it compile?" for a simulator, without signing | No iPhone and no microphone, so no result about a locked screen |

With a Mac:

```sh
npm ci
# In app.json, replace com.example.voicepoc (ios.bundleIdentifier) with an identifier of your own.
npx expo prebuild --platform ios
open ios/VoicePOC.xcworkspace   # Signing & Capabilities: choose your team
npx expo run:ios --device --configuration Release
```

On the iPhone, turn on Developer Mode (Settings, Privacy & Security) and restart it. With a free account, also trust the developer under Settings, General, VPN & Device Management.

### What GitHub builds

`.github/workflows/mobile.yml` runs for changes in `apps/mobile` and apart from the website's checks.

| Job | What it does | First run, 2026-12-04 |
| --- | --- | --- |
| Check and bundle | `npm run check`, the JavaScript bundles for both systems, and `expo-doctor` as a warning only: it asks servers what is current, so it can turn red without a change here | 46 s |
| Android release build | Generates and builds the project for `arm64-v8a`, then reads the finished APK with `scripts/check-apk.sh`: the exact list of permissions, no `INTERNET`, not debuggable, the microphone service, the native code | 9 min 35 s |
| iOS compiles | Generates the project, installs the pods, compiles for the simulator and reads the app's `Info.plist` | 9 min 34 s |

The two native builds take about ten minutes each, and at most five macOS jobs of one account run at the same time. So on a pull request they run only if something other than our TypeScript,
tests and documents changed, which are files that cannot break them. On `main` they always run.

The APK is kept for a week with the run ("Artifacts"; a GitHub account is needed to download it). It is signed with the **public debug key** of Expo's template: for a test phone only.
It has the same key as the builds above, so it installs over them.

## The script for Android

`npm run test:locked` does the locked-screen tests (2 to 6, 8 and 9) the same way every time, for one phone or emulator on adb:

```sh
npm run test:locked -- --minutes 15                            # the app is installed already
npm run test:locked -- --minutes 45 --apk path/to/app-release.apk   # installs it first
npm run test:locked -- --minutes 15 --doze                     # with Doze forced, test 9
```

It looks for exactly one device, stops and opens the app, and waits. **You** give the permission and press Start, as a coach would. Then it checks that the microphone service
runs, locks the screen, checks that too, and leaves the phone alone. At the end it collects Android's side (service, microphone use, audio, Doze, battery, why the app ended), asks
you to unlock and press Stop, reads the app's report from the system log, and prints the background lines. If the app did not survive, it opens it again and reads what had been saved.
Everything goes to a new folder in `test-results/`, which Git ignores. It judges nothing: the limits are below.

**What the cable changes.** A phone that has power never goes into Doze, and battery saver switches itself off. So the script tells Android that the phone is unplugged
(`dumpsys battery unplug`) and takes that back at the end. If it is stopped in between, run `adb shell dumpsys battery reset` yourself. Android then shows a battery level that stands still, so
**a run on the cable says nothing about battery use**. An open adb connection over USB can also keep a phone more awake than in a pocket. For the runs that count:

- use adb over Wi-Fi: Developer options, Wireless debugging, then `adb pair` and `adb connect` with the addresses shown there, and take the cable out. The script sees that there is no power and changes nothing;
- or do without adb: start the test by hand, lock the phone, and use "Share diagnostics" at the end. That is the run closest to a real match.

## How to run one test

1. Note the phone and the system version, and unplug it: charging switches off some power saving. The app notes the battery level, whether it is charging, the battery saver and, on Android,
   whether the app is battery optimised, at the start, about every five minutes and at the end.
2. Open the app, press "Ask for permission", then Start. Check that the banner says "MICROPHONE ON, audio is arriving", and on Android that the notification is there.
3. Keep some sound going, such as a radio or talk on another device about two metres away. Otherwise a muted microphone is hard to tell from a quiet room.
4. Do what the test says. Write down the time of each step.
5. Unlock, open the app, and **wait ten seconds before anything else**. The app needs five of them to decide whether missing audio was lost or only late.
6. Press Stop, then "Share diagnostics", and keep the text with the result.

If the app was killed, it says at the next start that the last session ended without Stop. Press "Share diagnostics" **before you press Start again**: the report of that session, up to
30 seconds before the end if audio was arriving, is at the bottom. That is a result too. On Android, `adb shell dumpsys activity exit-info com.example.voicepoc` gives the reason.

## What to read

| In the report | Question |
| --- | --- |
| `Audio received … % of the time` | Did all the audio arrive? |
| By app state, the `background` line | What happened while it was locked: share of the time, longest quiet, zeros |
| `JS timer` there | Did JS timers run? On Android they are expected to stop. That alone is not a failure |
| Gaps | Late but complete (JS was held up) or missing (capture stopped). The answer for a gap can still change during the minute after it |
| By minute | When exactly it went wrong. A missing minute means no JS ran at all |
| `Zero-only callbacks` | The system muted the microphone |
| `Wall clock … monotonic clock` | Did an Android phone put its CPU to sleep? |
| Battery | Level at the start and at the end, and whether the phone was charging or in battery saver. A start at 90% and an end at 78% is 12 points for that time |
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
| 6 | Whole match | 90 to 120 min, locked and unlocked as a coach would | The main result, and how much battery it took. Without a cable, from a battery below 100% |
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
| 19 | Permission taken away | While recording, turn the microphone off in the settings | Android ends the app; iPhone probably too. No notification left over, and the saved report at the next start |
| 20 | Notification buttons (Android) | Pause, Resume, Stop, all from the lock screen; then swipe it away | The app follows; a swiped notification comes back |
| 21 | Force-quit | Swipe the app away while recording | Recording stops; notification and microphone indicator disappear |
| 22 | Double taps | Start and Stop quickly, many times; Stop right after Start. The app ignores a second press within a second | Never a microphone indicator while the app says "Microphone off" |
| 23 | Microphone switch in quick settings (Android 12+) | Turn it off and on while recording | Zeros, then sound again |

For Android it helps to save the system log of a failed test, because the audio library reports some failures only there:
`adb logcat -d -s CentralizedForegroundService ForegroundServiceManager NotificationRegistry AndroidAudioRecorder BluetoothScoLink AAudio`. The script does it by itself.

## Results

Add a row for every run. Leave nothing out, least of all the failures. **Tests that are not in this table are not run.**

| Date | # | Phone and system | Build | Battery saver | Audio % in background | Longest quiet | Zeros | Timers ran | Pass / fail | Notes, diagnostics file |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-04 | 1 | Samsung Galaxy A23, Android 14, One UI 6.1 | Release | Off | Screen on for 7 min 47 s: 100% | 0.4 s, at the start | None | 465 of 467 | Pass | The first minutes of the long run below |
| 2026-12-04 | 3 | The same | Release | Off | 100% of 521 s | 0.1 s | None | 0 of 521 | Pass | Nothing was played near the phone, only the sounds of the room. The run ended because the app's screen was closed, not with Stop. The microphone was released |
| 2026-12-04 | 4, 5 | The same | Release | Off | **100% of 7421 s (2 h 3 min 41 s)** | **0.1 s** | None | 0 of 7421 | **Pass** | See below |
| 2026-12-04 | 7 (part) | The same | Release | Off | 100% of 255.9 s | 0.1 s | None | 0 of 255 | Pass | Only a video app and the browser, no camera and no chat app. See [below](#the-shorter-runs) |
| 2026-12-04 | 8, 15 | The same | Release | **On** | 100% of 1202.7 s, about 19 min of it locked | 0.1 s | None | 0 of 1202 | Pass | A 5-minute timer rang behind the lock screen. See [below](#the-shorter-runs) |
| 2026-12-04, into the 5th | 5 | The same | Release | Off | **100% of 16982.7 s (4 h 43 min)** | **0.1 s** | None | 0 of 16981 | **Pass** | See [below](#the-second-long-run) |
| 2026-12-04 | 11, 12 | The same | | | | | | | Not run | The phone had no SIM card, so it could not be called. A call over the internet was not used instead, it is a different test |
| | 16, 17 | | | | | | | | Not run | Not known whether there is a headset to test with |
| | 2, 6, 9, 10, 13, 14, 18 to 23 | | | | | | | | Not run | |
| | All | iPhone | | | | | | | Not run | |

### The first long run

- The phone was left alone, locked once, unplugged, with Samsung's own battery settings as they were ("battery optimised"). adb over Wi-Fi was connected and used about every 10 minutes, and more often
  for some 15 minutes in the middle. That can keep a phone more awake than it would be in a pocket.
- The screen was switched off with the key event that the side button sends. The phone's own screen timeout is 30 minutes.
- 600 callbacks in every full minute; the first has 597, because opening the microphone takes a moment. No gap over 0.5 s, no interruption, no change of input.
- Real sound arrived, not just something other than zero. About 13 minutes after locking, somebody started an audiobook on loudspeakers in the room. The loudest moment of a minute was
  mostly between -30 and -42 dBFS before (median -36) and mostly between -10 and -17 dBFS from then on (median -14), while the phone stayed locked.
- Android was in light Doze when it was looked at after 14 minutes, and in deep Doze by itself when it was looked at after 94 minutes. The app was not muted and not killed.
- Battery: 59% at the start, 57% after 2 h 12 min. The scale is whole percents, so this says "little" and not how much.
- On Stop the service ended within the same second (system log). Six minutes later there was no notification, no microphone use and no wake lock. What the banner said was not noted.
- The saved report, read after a restart of the app, was the same as the one printed at Stop.

### The shorter runs

Same evening, same installed build, unplugged, "battery optimised". The owner pressed everything by hand; times are the phone's clock.

**Other apps in front** (21:05:58 to 21:10:17, 4 min 20 s instead of the 5 the plan asks for):

- The app was in the background for 255.9 s. By the owner's account that was YouTube and the browser. 2593 callbacks in the session, no gap over 0.5 s. Android had not muted the app in any sample, taken about every 13 s from 21:06:21 on.
- 16 s after Start another app took the sound for good (`onAudioFocusChange: -1`), and the app logged "Interruption began". An end never came, although all the audio arrived. The owner saw the message on
  coming back. The banner of the installed build showed it as long as the session lasted; since then it leaves the interruption out while audio arrives. That new banner has not been on a phone.
- The colour of the banner was not noted.

**Battery saver, locked, with a timer** (21:12:46 to 21:33:07):

- The screen was off from 21:13:28 at the latest until the app was opened at 21:32:50. Battery saver was on in all six readings. 12203 callbacks, 600 in every full minute after the first, no gap over 0.5 s.
- With battery saver on, Android went into deep Doze within about two minutes (seen at 21:15:36) and stayed there in every later sample, about every two minutes until 21:31:45. The app was not muted.
  adb over Wi-Fi was connected, which can keep a phone more awake than it would be in a pocket.
- The timer rang at 21:18:09. The app logged "Interruption began", and five seconds later "Interruption ended". Not one callback was missing in that minute.
- Battery: 54% at the start and at the end, in whole percents.
- On Stop the service ended within the same second (system log). What the banner said was not noted.

### The second long run

21:33:22 to 02:16:39, 4 h 43 min 17 s, the same evening and the same installed build, unplugged, "battery optimised", battery saver off.

- 169965 callbacks, 16996.5 s of audio in 16996.9 s. No gap over 0.5 s, no zeros. The two clocks agree, so the CPU did not sleep. The report keeps the last 240 minutes: 600 callbacks in every full one.
- The owner had been asked to lock the phone and leave it on a table. That it was locked all the time is the owner's word, the report only knows that the app was in the background. Nobody wrote down
  whether Android was in Doze. The phone was not reachable over adb at the start, and reachable again about half an hour later.
- The app was in front twice, for 0.2 s or less, at 22:20:32 and 22:34:19. The longest stretch in the background without a break was 13339.3 s (3 h 42 min).
- **Two interruptions**, from 22:20:17 to 22:20:32 and from 22:34:07 to 22:34:18. Something on the phone borrowed the sound and gave it back (`onAudioFocusChange: -2`, then `1`); the two moments in front came right
  after that. **What it was is not known.** They show that such an interruption ends by itself and costs nothing: 600 callbacks and no zeros in each of the minutes they touch.
- The room was quiet: the loudest moment of a minute was -44.7 dBFS in the median of those 240 minutes, and never all zeros.
- Battery: 54% at the start, 49% at the end, in whole percents.
- On Stop the service ended within the same second (system log). What the banner said was not noted.

### What is still missing for a "yes"

Test 5 has passed twice on this phone, and not in a pocket. The rule [above](#what-counts-as-a-pass) asks for tests 5 **and 6** three times in a row, on three kinds of phone. Test 6, locking and unlocking as a coach would during a whole match,
has not been run at all. The battery saver run is too short to count as test 5. So the rule is not met, on this phone either.

## What the emulator showed

**This is an emulator, not a phone. None of it belongs in the table above.** It shows that the app works, that the measuring works, and what Android 16
does when no phone maker has changed it. The virtual microphone delivers silence (and at times a fixed noise of -71 dBFS), so "ALL ZEROS" in these reports is the emulator and
not the app being muted. Whether Android muted the app was read from `dumpsys audio` (`silenced:`) instead. The computer's own microphone was never connected.

Release build of 2026-12-04, Google's Android 16 image (API 36, x86_64), 2 GB of memory, screen lock with a PIN. The runs were made with `npm run test:locked`, with adb playing the person.
The permission questions, the notification buttons, the microphone switch and run 5 were done with earlier builds of the same day.

| # | Test | Audio in the background | Longest quiet | Gaps over 0.5 s | JS timer | Android's side |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Locked, 50 min, "unplugged" | 100% of 3007.9 s | 0.3 s | 0 | 0 times | Not silenced; wake lock `AudioIn` held for the whole time; light Doze came by itself after 5 min |
| 2 | Locked, 10 min, Doze forced | 100% of 607.9 s | 0.4 s | 0 | 0 times | State `IDLE` at the end, not silenced, wake lock held |
| 3 | Locked, 6 min, battery saver on, battery at 42% | 100% of 368.5 s | 0.4 s | 0 | 0 times | The report shows 42%, "on battery" and "battery saver ON" |
| 4 | Locked, app crashed on purpose after about a minute | 100% of the 53.6 s that were saved | 0.1 s | 0 | 0 times | The next start printed the saved report; Android gave "app crash" as the reason |
| 5 | Locked, 3 min, **computer out of memory** and compiling shortly before | 98% of 198.2 s, the rest arrived later | 1.2 s | 14 in the session | 0 times | Not silenced. Most gaps fall in the seconds in which the script was reading dumps. Repeated as run 1, and the gaps were gone |

| What was done | What happened |
| --- | --- |
| First start, refuse, refuse again, allow in the settings | Refused once: asks again. Refused twice: "The microphone is blocked" with a way to the settings. After allowing it there, the app asks for notifications next, also after a first "no". Start works only when both are there |
| Start; the same place tapped three times | One recording. Service of type microphone, notification and Android's microphone indicator on |
| Start and Stop, eight times, 1.3 s apart | Eight recordings, nothing left on at the end |
| Stop on the screen, and Stop in the notification | Service, notification and microphone use gone within 4 s (by `dumpsys` and `appops`) |
| Pause and Resume in the notification | The app and the notification follow. While paused, Android does not count the microphone as used |
| Call that is not answered, locked | "Interruption began" and "ended"; audio never stopped, the app was not silenced |
| Call answered for 20 s, locked | Android silences the app for as long as the call lasts (`silenced:true`) and the library opens the input again. When the call ended, audio was back within seconds, still locked |
| Timer rings behind the lock screen | Interruption began and ended, audio went on |
| Settings and Chrome in front for a minute | 100% of 67.5 s, no gaps |
| Google's voice search opens over the app | Android silences the app. Callbacks came unevenly while the search started (14 gaps up to 1.1 s, all late and none lost) |
| Microphone switch turned off and on, unlocked | `silenced:true`, then false again |
| Microphone permission taken away while locked | Android ended the app at once ("permissions revoked"). No service, notification or microphone use left. The next start offered the saved report |
| What is on the disk after all sessions, almost an hour and a half of recording in total (the app's whole private folder, read through a debuggable build of the same code) | Two text reports of 6 kB, an empty marker, a small settings file of Expo and Android's own start cache. No audio. No folder of the app on the shared storage |
| Network | The release build has no `INTERNET` permission and its process is not in Android's network group (`inet`), so it cannot open a connection. No traffic was counted for it |
| App removed from the list of recent apps | Recording stopped, service and notification gone. The next start shows "Microphone off" |
