# Voice POC (Expo development build)

A throwaway app with one question: can a coach press Start, lock the phone, and have an Expo app go on
receiving microphone audio for a whole match?

**First answer, from one phone:** on a Samsung Galaxy A23 (Android 14) the release build received all the audio behind the locked
screen, in runs of 2 hours and almost 5 hours, and in 20 minutes with battery saver on. That was on 2026-12-04, with no call and no Bluetooth. **The
question is still open.** The [test plan](docs/device-test-plan.md#results) asks for more runs, more phones and an iPhone, and most of its tests are
not run. The release build was also used on an Android 16 emulator. The iPhone app
compiles for the simulator, and nobody has ever started it.

- [docs/findings.md](docs/findings.md): the two audio libraries compared, what is known and unknown, and whether
  Kotlin or Swift is needed.
- [docs/device-test-plan.md](docs/device-test-plan.md): how to build and install it, what to test, what counts as a pass, and what
  a phone and an emulator showed.

## What it does

One screen. Ask for permission, Start, Stop, and a banner that always shows the microphone state. On Android a
notification stays up while the microphone is on. While it runs, the app measures the audio it receives: callbacks,
gaps, levels, total seconds, JS timers, app states, interruptions, routes and the battery. "Share diagnostics" hands that over as
text through the phone's share sheet.

- Nothing starts by itself, and closing the screen or swiping the app away is meant to stop it.
- No audio is stored. File output in the library is never switched on; samples are measured and dropped.
- The app's own code makes no network calls. On Android the release build does not even have the `INTERNET` permission
  (`plugins/releaseWithoutInternet.js`), so the system refuses any connection. A development build has it, because it loads its
  code from Metro on your computer. iOS has no such permission to leave out.
- The report, text only, is saved in the app's private folder at every change of app state and at least every 30 seconds while audio arrives: two
  files that take turns, replaced each time. If the phone kills the app, the next start offers what was saved. The
  files disappear with the app and are not in Android backups.
- The finished report is also printed to the phone's system log, where the test script reads it over adb.
- No Supabase, no match events, no speech recognition, nothing shared with the web app.

## Versions

Expo SDK 58, React Native 0.88.1, React 19.3.0, react-native-audio-api 1.0.2, TypeScript 6.0. On 2026-12-04 these were the
current stable Expo SDK with the versions it asks for, and the newest release of the audio library (TypeScript 7 exists, SDK 58's template uses 6). `expo-battery` and `expo-file-system` are
the SDK's own. Expo already brought the second one along; the first adds two small native readers and no permission. SDK 58 needs Android 7+ or iOS 16.4+, and
Xcode 26.4+ ([table](https://docs.expo.dev/versions/latest/)).

It does not run in Expo Go: react-native-audio-api has native code.

## Work on it

This folder is its own npm project. It is not a workspace of the web app, and commands run from here.

```sh
npm ci
npm run check     # typecheck, lint and unit tests
npm start         # Metro, for an installed development build
npm run test:locked -- --minutes 15   # the locked-screen test, with an Android phone connected
```

`android/` and `ios/` are generated (`npx expo prebuild`) and not committed. The settings are in `app.json`.

The tests run on Node's own test runner (Node 22.18 or later), with no test framework to install. They are named `*.check.ts`
and not `*.test.ts` because the web app's vitest searches the whole repository for `*.test.ts`.

GitHub runs the same checks and builds both apps for changes in this folder (`.github/workflows/mobile.yml`,
[what it does](docs/device-test-plan.md#what-github-builds)). It has nothing to do with the website's CI.

Relative imports have their `.ts` ending so that Node can run the same files as Metro.

| Path | What |
| --- | --- |
| `src/session/voiceSession.ts` | Start and Stop, with all the awkward moments. No React Native in it. |
| `src/diagnostics/` | The measuring and the report. No React Native in it. |
| `src/engine/types.ts` | The small interface an audio library has to fit. |
| `src/engine/audioApiEngine.ts` | The only file that records. |
| `src/permissions.ts` | Microphone and notification permission. |
| `src/phone.ts` | Reads the battery; reads and writes the saved report. The only file that touches the disk. |
| `plugins/releaseWithoutInternet.js` | Takes `INTERNET` out of the Android release build when `android/` is generated. |
| `scripts/locked-screen-test.ts` | The locked-screen test over adb, for a phone or an emulator. |
| `scripts/check-apk.sh` | What a release APK has to look like, read from the finished file. GitHub runs it after its build. |
| `src/voiceTest.ts`, `src/VoiceSessionScreen.tsx` | Puts it together and shows it. |

## Decisions somebody has to make

- **App identifiers.** `com.example.voicepoc` is a placeholder for both platforms, and so are the name and slug. Real ones
  are permanent once an app is in a store.
- **Music.** Start asks other apps on Android to play more quietly, and lets them go on on iOS.
- **Bluetooth.** With a headset connected the library records from the headset. See the findings.
