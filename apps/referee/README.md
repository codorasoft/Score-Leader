# Referee app (first slice)

The beginning of the app a referee holds at the pitch: sign in, choose a league and a match, run the clock, record a goal for a player, undo it.
Arabic first, English second.

**It is a demo.** The leagues and players are invented and built in. There is no server, no Supabase and no microphone. What the referee records is kept
on the phone, really, and survives a killed app.

[docs/architecture.md](docs/architecture.md) is the plan for the real thing: what is built, what is missing, what comes when, and what the owner has to decide.

## Versions

Expo SDK 58, React Native 0.88.1, React 19.3.0, TypeScript 6.0, the same as the voice POC. Three more packages, all from the SDK:

| Package | For |
| --- | --- |
| `expo-sqlite` | The command log |
| `expo-crypto` | Random ids. Hermes has no `crypto` |
| `expo-constants` | The height of Android's status bar. Expo has it inside anyway |

On Android the release build has no `INTERNET` permission, and asks for none at all (`plugins/releaseWithoutInternet.js`, the same file as in the voice POC). A development build has it: it loads its code from your computer.

## Work on it

This folder is its own npm project and not a workspace of the web app. Commands run from here, with Node 22.18 or later.

```sh
npm ci
npm run check     # typecheck, lint and tests
npm start         # Metro
npm run android   # builds and starts a development build
```

`android/` and `ios/` are generated and not committed. On Windows build in a copy in a short folder such as `E:\slr\app`, as the voice POC describes: the native build makes very long file names, and a deeper folder was not tried.

The tests run on Node's own test runner and are named `*.check.ts`. SQLite in the tests is Node's, with the same SQL as on the phone. `tests/webParity.check.ts` loads files of the web app from `../../src`, so it needs the
whole repository, but not the web app's packages.

| Path | What |
| --- | --- |
| `src/domain/` | The rules: commands, replay, clock, and `recorder.ts`, the only way to record. No React Native in it |
| `src/ports.ts` | The interfaces to everything outside |
| `src/data/` | What is behind them: the SQLite log, demo accounts and leagues, a sender that sends nothing |
| `src/services.ts` | Chooses which implementation the app runs on |
| `src/i18n/` | Texts, plurals, language |
| `src/screens/`, `src/ui/`, `src/App.tsx` | What is on screen, and where one is |

## What was seen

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

## Placeholders

`com.example.refereedemo`, the name "Referee demo" and the missing icon. An identifier is permanent once an app is in a store, so the owner chooses it.
