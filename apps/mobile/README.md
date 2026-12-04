# Voice POC (Expo development build)

A throwaway app with one question: can a coach press Start, lock the phone, and have an Expo app go on
receiving microphone audio for a whole match?

**Not tested on any device yet.** Nothing here shows that listening survives a locked screen. The app exists so
that somebody with a phone can find out, and the results table in the test plan is still empty.

- [docs/findings.md](docs/findings.md): the two audio libraries compared, what is known and unknown, and whether
  Kotlin or Swift is needed.
- [docs/device-test-plan.md](docs/device-test-plan.md): how to build it, what to test, what counts as a pass.

## What it does

One screen. Ask for permission, Start, Stop, and a banner that always shows the microphone state. On Android a
notification stays up while the microphone is on. While it runs, the app measures the audio it receives: callbacks,
gaps, levels, total seconds, JS timers, app states, interruptions and routes. "Share diagnostics" hands that over as
text through the phone's share sheet.

- Nothing starts by itself, and closing the screen or swiping the app away is meant to stop it.
- No audio is stored. File output in the library is never switched on; samples are measured and dropped.
- The app's own code makes no network calls. A development build does talk to Metro on your computer, so the generated Android project keeps
  the `INTERNET` permission. A real app would be checked again for what its release build may do.
- The diagnostics are in memory only, so a killed app has none. "App process started" in the report shows a restart.
- No Supabase, no match events, no speech recognition, nothing shared with the web app.

## Versions

Expo SDK 58, React Native 0.88.1, React 19.3.0, react-native-audio-api 1.0.2, TypeScript 6.0. On 2026-12-04 these were the
current stable Expo SDK with the versions it asks for, and the newest release of the audio library (TypeScript 7 exists, SDK 58's template uses 6). SDK 58 needs Android 7+ or iOS 16.4+, and
Xcode 26.4+ ([table](https://docs.expo.dev/versions/latest/)).

It does not run in Expo Go: react-native-audio-api has native code.

## Work on it

This folder is its own npm project. It is not a workspace of the web app, and commands run from here.

```sh
npm ci
npm run check     # typecheck, lint and unit tests
npm start         # Metro, for an installed development build
```

`android/` and `ios/` are generated (`npx expo prebuild`) and not committed. The settings are in `app.json`.

The tests run on Node's own test runner (Node 22.18 or later), with no test framework to install. They are named `*.check.ts`
and not `*.test.ts` because the web app's vitest searches the whole repository for `*.test.ts`.

Relative imports have their `.ts` ending so that Node can run the same files as Metro.

| Path | What |
| --- | --- |
| `src/session/voiceSession.ts` | Start and Stop, with all the awkward moments. No React Native in it. |
| `src/diagnostics/` | The measuring and the report. No React Native in it. |
| `src/engine/types.ts` | The small interface an audio library has to fit. |
| `src/engine/audioApiEngine.ts` | The only file that records. |
| `src/permissions.ts` | Microphone and notification permission. |
| `src/voiceTest.ts`, `src/VoiceSessionScreen.tsx` | Puts it together and shows it. |

## Decisions somebody has to make

- **App identifiers.** `com.example.voicepoc` is a placeholder for both platforms, and so are the name and slug. Real ones
  are permanent once an app is in a store.
- **Music.** Start asks other apps on Android to play more quietly, and lets them go on on iOS.
- **Bluetooth.** With a headset connected the library records from the headset. See the findings.
