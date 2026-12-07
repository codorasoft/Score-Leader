# Referee app (first slice)

The beginning of the app a referee holds at the pitch: sign in, choose a league and a match, run the clock, record a goal for a player, undo it.
Arabic first, English second.

**It is a demo.** The leagues and players are invented and built in. There is no server and no Supabase. What the referee records is kept
on the phone, really, and survives a killed app. The microphone can be turned on in a match. The app then shows whether sound arrives, and **understands nothing**: no goal and no card comes from it, and no sound is saved or sent.

- [docs/architecture.md](docs/architecture.md) is the plan for the real thing: what is built, what is missing, what comes when, and what the owner has to decide.
- [docs/one-mobile-app.md](docs/one-mobile-app.md): how this app and the voice POC in `apps/mobile` become one, and what a release still needs.
- [docs/readiness.md](docs/readiness.md): what the match screen still lacks compared with the web's, and the pull requests that close the gap.
- [docs/voice-experiments.md](docs/voice-experiments.md): the next tests on phones, and how recognition of Arabic commands will be judged.
- [docs/arabic-voice.md](docs/arabic-voice.md): which recogniser first, how a sentence becomes a confirmed command, and the experiment that decides.
- [docs/poc](docs/poc/device-test-plan.md): what the POC found out and measured on a phone, kept word for word.

## Versions

Expo SDK 58, React Native 0.88.1, React 19.3.0, TypeScript 6.0, the same as the voice POC. More packages, all but one from the SDK:

| Package | For |
| --- | --- |
| `expo-sqlite` | The command log |
| `expo-crypto` | Random ids. Hermes has no `crypto` |
| `expo-constants` | The height of Android's status bar. Expo has it inside anyway |
| `react-native-audio-api` 1.0.2 | The microphone, with Android's service and notification. Chosen in the POC ([why](docs/poc/findings.md)) |
| `expo-battery`, `expo-file-system` | For the measurements: battery level and saver, and a text file beside the database |

On Android the release build has no `INTERNET` permission (`plugins/releaseWithoutInternet.js`), so the system refuses it every connection. It has five: the microphone, its service, notifications and audio settings. `scripts/check-apk.sh` compares a finished APK with that list. A development build has it: it loads its code from your computer.

## Work on it

This folder is its own npm project and not a workspace of the web app. Commands run from here, with Node 22.18 or later.

```sh
npm ci
npm run check     # typecheck, lint and tests
npm start         # Metro
npm run android   # builds and starts a development build
npm run test:locked -- --minutes 15 --serial <device>   # the locked-screen test over adb, with a release build installed
npm run score:voice -- results.tsv --by dialect         # scores a table of recognition tests
npm run score:voice -- results.tsv --rules              # the same, with the web app's rules making the commands from "heard"
```

`android/` and `ios/` are generated and not committed. On Windows build in a copy in a short folder such as `E:\slr\app`, as the voice POC describes: the native build makes very long file names, and a deeper folder was not tried.

The tests run on Node's own test runner and are named `*.check.ts`. SQLite in the tests is Node's, with the same SQL as on the phone. `tests/webParity.check.ts` loads files of the web app from `../../src`, so it needs the
whole repository, but not the web app's packages.

| Path | What |
| --- | --- |
| `src/domain/` | The rules: commands, replay, clock, and `recorder.ts`, the only way to record. No React Native in it |
| `src/ports.ts` | The interfaces to everything outside |
| `src/data/` | What is behind them: the SQLite log, demo accounts and leagues, a sender that sends nothing |
| `src/voice/` | The microphone: session, engine, measurements. It knows nothing of the match, and a test keeps it that way |
| `src/services.ts` | Chooses which implementation the app runs on |
| `src/i18n/` | Texts, plurals, language |
| `src/screens/`, `src/ui/`, `src/App.tsx` | What is on screen, and where one is |
| `scripts/` | The check of a finished APK, the locked-screen test, the score of recognition tests |

## What was seen

### The match

On 2026-12-04, with the release build for x86_64 on an Android 16 emulator whose system language is English. Not on a phone, and nothing on an iPhone.

- The first start is in Arabic and right to left, without a restart. English turns everything around at once.
- A goal was tapped and the app stopped with `am force-stop` right after. At the next start the match was open, the goal was there with the time of the first tap, and the clock had gone on. The clock was also right after 45 seconds in the background and after a reboot of the emulator.
- "No assist" tapped twice at once recorded one goal, and "Yes, undo" tapped twice took back one.
- Undo took a goal back together with its assist.
- The other account saw none of the first one's matches or events, and the first one found everything again.
- 360 × 640 dp, system text at 130% and 200%, three-button navigation: nothing was cut off or out of reach. The demo has long names and names in both scripts for this.
- `typeof Intl.PluralRules` and `typeof crypto` are `undefined` in this version of Hermes.

Found and put right on the way: Android cut a short Arabic team name after its first word, because it measured the text too narrow, so such texts now get the full width. `StatusBar.currentHeight` was 0 after the reboot, and the header was under the status bar.

Not done: TalkBack (labels and roles were only read from the view tree), a phone in sunlight, a full disk or a damaged file on a device (both are in the tests), a real match.

Known and left: with three-button navigation Android draws its bar in white under the dark app.

### The microphone

On 2026-12-05, again **only on the Android 16 emulator**, with the release build and adb as the person. It shows what the app does. It is no evidence about phones: an emulator has no real microphone, no Samsung and no Bluetooth.
Its microphone gave silence most of the time, so the bar often said "only silence arrives", which is true there. The phone tests of this app are all still to be done ([voice-experiments.md](docs/voice-experiments.md)).

- Installed over the build without voice: the match and its events were still there.
- Nothing was asked before "Allow" was pressed. Refused once, it can be asked again; refused twice, the app says that it is blocked and opens the settings. After that it asks for the notifications.
- Start tapped three times at once started one recording. The service of the microphone type, the notification in the app's language and Android's microphone sign were there, in Arabic and in English.
- Clock, goal and assist were recorded while listening, with the bar on every question. The app was stopped with `am force-stop` in the moment of the last tap: the goal and its assist were there at the next start with the time of the first tap, the clock had gone on, the microphone was off,
  and the measurements had what was saved from the session that was cut short.
- Screen off for 6 minutes while listening and with the clock running (`npm run test:locked`): audio for 100% of the time in the background, longest quiet 0.2 s, 0 of 362 timers. The match clock was right afterwards.
- 40 seconds behind another app: still listening. Stop in the bar, Stop in the notification, Pause and Resume there, leaving the match, removing the app from the recent ones, taking the permission away (Android closes the app): service, notification and microphone use were gone each time, and Pause was shown as a pause.
- After a restart of the emulator the match was there, and nothing listened.
- 360 × 640 dp with three-button navigation and system text at 200%: the bar leaves room for the match, and Stop is reachable.
- Changing the phone's text size during a match makes Android build the screen again, which ends the listening. It has to be started again by hand. The match goes on.

Found and put right: the first tap after opening the measurements was lost, and the bar filled a small screen at 200%.

Not tried: an answered call, another recorder, a full disk while listening (only in the tests), TalkBack.

## Placeholders

`com.example.refereedemo`, the name "Referee demo" and the missing icon. An identifier is permanent once an app is in a store, so the owner chooses it.
