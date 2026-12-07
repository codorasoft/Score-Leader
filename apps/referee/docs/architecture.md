# Referee app: architecture

The app a referee holds at the pitch. It records one short match at a time: clock, goals, cards, swaps, undo, later by voice.

Each part below says what is **built** in this folder and what is **planned**. Nothing here talks to a server yet.

"The sync design" is the draft in pull request #92 (`docs/superpowers/specs/2026-12-04-match-sync-design.md`): which phone may record, how commands are sent and decided.
This app keeps to its command format. **How to send, who may record and what the server decides follow that document, not this one.** It is being revised after a review towards a smaller first version; where the two differ, it counts.

## In short

| Question | Decision |
| --- | --- |
| Truth on the phone | An append-only list of commands in SQLite. Score, teams, timeline and clock are computed from it. Nothing else is saved |
| Clock | A start time and the seconds before it. No timer counts anything |
| Web rules | Written again as a small reducer, and compared with the web app's own code in the tests. A shared package comes later, when a third user needs it |
| Navigation | Account, league, match: one line, kept in the settings. A navigation library when the first side branch comes |
| Language | Arabic first. The direction is a style on the root view, so it changes at once and needs no restart |
| Who may record | Today only the league's owner. A referee who is not the owner needs the server change [below](#who-is-a-referee) |

## Who is a referee

**Today there is no referee.** Read in `supabase/migrations/20261006000001_tenancy_schema.sql` and `…0002_tenancy_policies.sql`:

- An account is a row in `admin_profiles` with the role `admin` or `superadmin`. Only the superadmin makes accounts (Edge Function `create-admin`).
- A league has exactly one owner. `owns_league(league_id)` is true for that owner while the account is enabled.
- Every match table has the policy "owner write": only the owner inserts, changes or deletes. The superadmin reads everything and records nothing.
- `finish_match` and `confirm_teams` run with the caller's rights, so the same rule holds there.
- Anyone, signed in or not, can read an available league: names, teams, scores.
- Features (`cards`, `swaps`, …) belong to the owner's account. The web app hides what is off. For cards and swaps the database does not check it.

So the first version works for a coach who owns the league and referees himself. Giving a friend the phone works. Giving a friend an account does
not, short of sharing the owner's password, which also gives away every player, booking and setting.

**What is missing for a referee who is not the owner** (nothing of it exists). The sync design proposes the database side, and it fits this app:

1. A table `league_members`: account, league, optionally one booking or one match, an end time, and when it was revoked. The owner grants and revokes.
2. **No table rights for a referee.** The function that accepts commands checks the right, and the "owner write" policies stay as they are. So a referee
   cannot edit players or old results, and everything he does is in the command history under his own account.
3. The same function checks the features `cards` and `swaps`.

The app's side, not in the sync design:

4. Accounts. `AdminProfile.role`, `RequireRole` and `create-admin` know two roles today and have to learn a third, or referees get an account without any row in `admin_profiles`.
5. The list of leagues. "My leagues" is `leagues` filtered by the owner today. A referee needs the leagues, or the single booking, of his grants.
6. An invitation: how the owner finds the referee's account, and how the referee hears of it. The lightest one is a code or link for one booking.

Two different questions stay separate: **may this account record in this league** (above) and **which phone is recording this match** (the lease, from the sync design). A league that is not switched over answers `off`: this app then shows the match and records nothing.

## Screens

| Screen | State |
| --- | --- |
| Sign in | Built with two demo accounts. Planned: email and password as on the web |
| Leagues | Built. Planned: skipped when there is only one |
| Matches of a league | Built on demo data. Planned: the matches of the open booking, the running one first |
| Match: score, clock, goal with assist, undo, timeline | Built |
| Match: own goal, cards, swap | Rules and tests built, screens planned |
| Interception, end of period, extra time, shoot-out, result and next match | Planned |
| Waiting and refused changes | Built: the count on the match screen. Planned: a screen of its own |
| Voice | Built: the microphone on and off, and whether sound arrives. Nothing is understood yet |

**Navigation.** There is one way down, and Back goes up. The place is two ids in the settings, so an app that was killed opens on the running match.
A question (who scored, who assisted, really undo) takes the whole screen instead of floating above the match: ten players fit on a small phone, there is nothing else to hit by
mistake, and the phone's Back goes one question back. About 30 lines in `src/App.tsx` do this. When the first side branch comes (refused changes,
settings), use React Navigation's native stack: it brings the iOS swipe back and Android's predictive back.

**React Navigation has a price on Windows.** It needs `react-native-safe-area-context`, and the Android build of that stopped here with `ninja: error: mkdir`, also in the short folder
`E:\slr\app`: its generated C++ files get object names of about 300 characters, and Windows allows 260. `react-native-screens` has generated code of the same kind and was not tried.
Ways out: turn on long paths in Windows (`LongPathsEnabled`, for the whole computer, not tried here), or build Android on GitHub's Linux machines. Until then `src/ui/Page.tsx` keeps clear of the status bar by itself.

**At the pitch.** Nothing to tap is lower than 56 points, and Goal is 80. Goal does not move when the added time appears. Dark, with white text and team colours as on the web. Scores are 48 points high and the clock 60; nobody has looked at them in sunlight yet.
Planned with the real match screen: the screen stays on while the clock runs (`expo-keep-awake`), and it vibrates and sounds at the end of a period.

## The match is its commands

Built in `src/domain`. A command is what the referee did, in the sync design's format. It is saved exactly as it will be sent and never rewritten:

```ts
{ v: 1, commandId, matchId, leagueId, deviceId, leaseEpoch, seq, type, payload, occurredAt, clock: { period, elapsedSeconds } }
```

| `type` | `payload` | Notes |
| --- | --- | --- |
| `clock_start`, `clock_pause` | empty | Pause keeps the seconds that were on the button, as the web does |
| `goal` | `playerId, teamId, assistId?` | The assist is part of the goal, so it can't be saved, refused or undone without it |
| `own_goal` | `playerId, teamId` | `teamId` is the player's own team. The goal counts for the other one |
| `card` | `playerId, teamId, card, suspensionMinutes?, suspensionStartedAt?` | 2, 3 or no minutes, as on the web. `suspensionStartedAt`, red only: server time of the confirm, when the suspension starts (the web's `suspension_started_at`). A card saved without it counts from `occurredAt` |
| `swap` | `playerA, teamA, playerB, teamB` | The teams they leave. One player may be from a waiting team |
| `undo` | `target` | The command it takes back. The event has the same id |

Planned: `interception` (with `teamId` too), `suspension_end`, `period_end`, `period_start`, `shootout_start`, `finish`. They are new types: commands saved by this version stay as they are.

- **`replay(setup, commands)`** gives the state. The same commands give the same state, however often one of them comes. An unknown type changes nothing.
- **`teamId` is the team the player was in at the tap.** After later swaps nobody could find that out. A goal stays with the team it was tapped for, also if a swap before it is refused; whether it counts then is the server's decision.
- **`refusal(setup, state, action)`** says why something can't be recorded now, with the server's reasons. It is asked before a command is saved, never afterwards.
- **An assist comes from the scorer's own team.** The web app also offers the other team's players. The sync design refuses such a goal, so this app does not offer it.
- **The moment is taken at the first tap.** Goal reads the clock and makes the `commandId`; choosing the players takes as long as it takes. A double tap on the last button is the same command and not a second goal.
- **Undo** takes back the last event that still counts, as on the web. Replaying also knows the undo of an earlier one, which the server allows. Yes tapped twice takes back one event, because the undo names it. The undone event stays in the log. There is no redo: he enters it again.
- **The score is never saved or sent.** It is the number of goals that count.

## The clock

Built: `startedAt` (server time) and `elapsedSeconds` before it, both from the commands. On screen is `elapsedSeconds + (now − startedAt)`.

- **Why no counter.** On Android JavaScript timers stop when the app leaves the screen: 0 of 7421 ran in 2 hours behind the locked screen of the Galaxy A23 in the voice POC
  (`apps/mobile/docs/findings.md`, PR #91). A killed app counts nothing at all. A timer here only redraws, four times a second, and the clock is read again when the app comes back.
- **Why not the monotonic clock.** `performance.now()` does not advance while an Android phone is in deep sleep, and it starts again with the process.
- **Server time** is planned, as in `src/lib/serverClock.ts`: ask `server_now`, keep the difference, use it offline. In this app `now` is one function given to the recorder.
  Ask when the app opens, when it comes to the front and when the signal returns, but **do not change the difference while the clock runs** unless it is off by more than 2 seconds, so the clock does not visibly jump.
- **If somebody changes the phone's time during a match** the clock moves with it, here and on the web. Planned: while the app runs, compare both clocks of the phone every time it redraws, and take a sudden gap out again.
- **The end of a period** is not recorded by the clock. The referee ends it, and what is over the limit is shown as added time.
- **A sound at the end with the phone locked** needs a local notification planned at Start and cancelled at Pause. That is a permission and a decision of its own.

## Storage

Built: one SQLite file through `expo-sqlite`, in the app's private folder.

| | Durable when it returns | All or nothing | Size | Verdict |
| --- | --- | --- | --- | --- |
| **SQLite** (`expo-sqlite`) | Yes: WAL with `synchronous = FULL` waits for the disk | Yes, also after a power cut | No limit that matters | **Chosen** |
| AsyncStorage | Not promised | One key at a time, and a list means writing the whole list again | 6 MB on Android by default | The web outbox's weak point once more |
| A file with one line per command (`expo-file-system`) | Its source has no call that waits for the disk | We would have to find and cut a half-written last line ourselves | Fine | SQLite's log, written by us |
| MMKV | Memory-mapped, the system writes it later | Per key | Meant for small values | Third-party native code, made for settings |

- **Two tables.** `commands` gets rows and never loses or changes one: triggers refuse it. `decisions` has what the server decided, accepted or refused, and the first decision is final. A third table has the settings.
- **Saved first, shown second.** Saving is synchronous, and the screen is computed from what was read back. If the phone can't save, the referee sees "NOT SAVED" and the question stays open.
- **Numbers.** `seq` is the order on this phone and nothing more. Nothing here needs it to be unique or without gaps; the log has its own order.
- **Accounts.** Every row has the account that recorded it. Reading, sending and the refused list take an account, so a sign-out or another account neither sends nor shows them. They wait.
- **A file that can't be read is never deleted or replaced.** The app says so and stops. It may hold the only copy of a match.
- **Size.** A command is about half a kilobyte. A booking of ten matches stays well below 1 MB. Deleting old matches is planned for when their last command has been accepted for 30 days; the trigger has to change with it.
- **The match setup** (teams, players, format) is built into the demo. The real app has to save it **before the first command**: without the names a killed app has a score and no buttons.
- **Secrets.** There are none today. Session tokens go to `expo-secure-store` (Keychain, Keystore), never into this file, and readable after the first unlock, so that sending can go on behind the lock screen.
  Check the size of a Supabase session against the store's limit first. The file itself has ids, first names and scores, which any visitor of the league's page can read: the phone's own encryption is enough. `expo-sqlite` can use SQLCipher if that changes.
- **Copies on a new phone.** Android: `allowBackup` is off. From what Android documents, a direct phone-to-phone transfer can ignore that, so exclude the file with data extraction rules as well. iOS: the folder is in the iCloud backup.
  Two phones with the same `deviceId` would give out the same numbers, so in the real app the `deviceId` belongs in the secure store, marked "this device only". Today it is in the settings table.

## The server and the local log

Built: `CommandSender` with one implementation that sends nothing, and `deliver()`, which asks for answers and keeps them. Planned, on the contract of the sync design:

1. **Opening a match** only shows it: the setup and the accepted history. It never claims the match.
2. **Recording starts with a tap of its own**, and that asks for the lease with its `epoch`. Another phone that records already is named, and taking over is another tap.
3. **On screen** is `replay(setup, [...history, ...own commands that were not refused])`. Every command counts once, by its id, so it does not matter whether an accepted command has come back in the history yet. Nothing flickers when an answer arrives.
4. **Sending** is in order, one request at a time, with the token of the account that recorded. Moments to try: something was saved, the signal is back, the app comes to the front. On Android no timer runs in the background, so there is no other moment there.
5. **Answers.** Only `refused` for a command takes it out of the queue without being counted: off the screen and into a list for a person, who enters it again by hand if it was right. `accepted` is done. `duplicate` carries the first decision, and that one is kept.
   `deferred`, no answer, and **any error of the request as a whole, also a 400**, mean: keep everything and stop. The same commands with the same ids go out next time.
6. **Realtime** is only a hint that the match has changed. The app then reads, as `useRealtime` does on the web. A missed message costs time and never data.
7. **Another phone took over:** the match becomes read-only here and says so. What still waits is sent and refused, and is then in the list.

**A match can't be finished without signal in the first version**, as on the web today. At a pitch with no signal at all the referee can record the first match and has to find signal before the next one. Worth saying to the owner, because here it matters more than on the web.

### What the referee sees

| State | Screen |
| --- | --- |
| Offline, things waiting | A quiet line with the count. Everything works. It is the normal case at a pitch, so it is no alarm |
| Refused | A red line that stays until somebody has looked. Each entry says what, who, when, and why. "Enter again" opens the normal question with the same player and time; it makes a new command |
| The phone could not save | A red line over the buttons, at once. The question stays open |
| Another phone is recording | Read-only, with the time since when. Taking over asks twice |
| Signed out, or the login ended | Recording goes on, under the account that opened the match. Only sending waits. The login is asked for when the match is over |
| The saved data can't be opened | The app stops, says that nothing was deleted, and warns against uninstalling |

Built are the first (worded for the demo), the third and the last.

## Voice

**Built: the microphone, and nothing that understands it.** The referee can turn it on in a match. A bar at the bottom of every screen then says that it is on and whether sound arrives, with Stop;
on Android the recording notification says it too. Leaving the match turns it off. The sound is measured and dropped. The code came from the voice POC; what moved, what is still to come and in which order is in [one-mobile-app.md](one-mobile-app.md).

| State | From `src/voice` | What the referee sees |
| --- | --- | --- |
| Off | `idle` | "Start listening", or what has to be allowed first. Built |
| Listening | `recording`, sound arrives | Red bar, "Sound is arriving. The app only listens." Built |
| On, and nothing comes | `recording`, muted, quiet or paused | Orange bar that says which of them. Built |
| Problem | `problem` | The bar says what to do. The buttons of the match stay usable. Built |
| Hold to talk | The same session, for one sentence | Planned |
| Understanding | Recogniser and interpreter | Planned: waiting, with Cancel. 15 seconds at most, as on the web |
| You confirm | `idle` again | Planned: the action in words, the player, Confirm and Change |

- **It can't disturb the match.** `src/voice` imports nothing of the match, its storage or its clock, and a test looks after that. Its numbers go to two small text files beside the database. An error while measuring, a full disk or a library that does not load ends in a line of the log or in a message.
  What is left is one process for everything: if the audio library crashes, the app closes. The commands are on the disk by then, as for any killed app.
- **Voice never gets a way of its own to the log.** What will come out of a sentence is an `Action` that goes through `MatchRecorder.record()` like the buttons, with the `Moment` from when the button was pressed, and after a tap.
- **The recogniser is missing,** and it is the biggest open question of voice. Candidates, sentences to test with and limits are in [voice-experiments.md](voice-experiments.md).
- **Hold to talk first, always confirm.** Why, and what continuous listening would need, is in [one-mobile-app.md](one-mobile-app.md#continuous-listening-or-hold-to-talk).
- **The measurements** open after holding the word "Voice" for three seconds and letting go. They are in the normal build because a phone test of another build would not prove anything about this one. A referee does not get there by accident, and finds only text if he does.

## Arabic first

Built:

- Arabic is the default, whatever the phone's language is. English is one button away, and the choice is kept.
- **Direction.** React Native's usual way is `I18nManager.forceRTL`, which only works after a restart of the app: the first start would be on the wrong side, and so would every change of language until the reload.
  Here the root view has `direction: 'rtl'`, and everything below follows at once. Styles say `start` and `end`, never `left` and `right`.
  A native window of its own (a `Modal`, an alert, the share sheet) does not inherit it, which is one more reason for questions inside the screen.
- **Mirrored:** header, team columns (team 1 is at the right), timeline, lists.
- **Not mirrored:** the clock, times in the timeline with their plus sign, play and pause symbols, and digits. Scores are one number per team inside its card, never "2–1" in a sentence, so no order can be read wrongly.
- **Numerals** are 0–9 in both languages, as on the web.
- **Names** in the other script are wrapped in Unicode isolates, so "Omar" does not turn an Arabic sentence around.
- **Words** are the web app's wherever it has them. The tests compare every shared key with `src/locales`.
- **Plurals.** Arabic has six forms. i18next takes them from `Intl.PluralRules`, which Hermes, the JavaScript engine here, does not have (see the [README](../README.md#what-was-seen) for how that was checked). The rules are 6 lines in `src/i18n/translate.ts`,
  and the tests compare them with Node's. The web app writes only `_one` and `_other` in many places, so its "3 لاعب" is not proper Arabic; this app has its own sentences there.

## The web app's rules

The pure files in `src/utils` hold years of decisions about draws, extra time and rotation. Three ways to use them:

| | For | Against |
| --- | --- | --- |
| **(a) Import `../../src/utils/…`** through Metro's `watchFolders` and TypeScript | One source at once. `matchClock`, `matchFormat`, `pitchOps` have type-only imports and would work | Metro has to watch the web app's folder. A package missing here could be found in the root `node_modules`. The web's files are checked with stricter settings here and fail. A web change can break the app without the app's CI running. They speak in table rows (`timer_started_at`, `OutboxOp`), which is what this app leaves behind |
| **(b) A package `packages/match-core`** | The right end state: web, app and server tests on the same rules | Moves web files in a live app. Root lint, vitest and Tailwind leave out only `apps/` and `.github`, so they would read the new folder. No second user needs it yet |
| **(c) Write it again, with parity tests** | No change to the web app. The reducer is new anyway: commands are not table writes | Two versions. The tests have to carry the weight, and they run only when this folder changes |

**Now (c).** The reducer is about 60 lines. `tests/webParity.check.ts` plays 300 random matches through the web's real `pitchOps`, `outboxOverlay` and `matchEdit` and through
the reducer, and compares score, teams, events and the next undo after every step (assists by the other team are left out, see above). It does the same with the clock, and compares team colours and words.

**Later (b), and the trigger is clear:** the first of period and draw rules needed here (`matchFormat`, `matchOutcome`, `matchRotation`), or the web app switching to commands. Copying those would be copying the part that is easy to get subtly wrong.
Until then `referee.yml` could also run when `src/utils/**` or `src/locales/**` change. It does not yet.

## Tests

| What | How | State |
| --- | --- | --- |
| Reducer, undo, clock, log, accounts, answers, plurals | `npm test`, Node's own runner, seconds | Built |
| A half-written command | The write-ahead log is cut at many places inside the last command, opened again, and goes on | Built, on Node's SQLite with the same SQL |
| The web's rules and words | Parity tests above | Built |
| The app on an emulator | By hand: see the README for what was seen | Done once |
| The same flow on every pull request | Maestro on an Android emulator: record, force-stop, reopen, in both languages | Planned with the real match screen |
| TalkBack and VoiceOver | By hand on phones | Planned. Labels, roles and focus are in the code and have not been heard |
| A real booking | The referee app beside the web app, compared afterwards | Planned before anybody relies on it |

## What comes together, and when

`apps/mobile` is a measuring tool, and `apps/referee` is the product's beginning. They become one app, with this one's code. How, and the order of the pull requests, is in [one-mobile-app.md](one-mobile-app.md); this table has the larger steps of the whole project. Each can be merged and left alone.

| Step | What changes | Risk |
| --- | --- | --- |
| 1. This folder | New files only | None for the web app: its build, lint, tests and CSS leave `apps/` out |
| 2. The POC's device tests | Nothing here. Done for one Android phone, see [poc/device-test-plan.md](poc/device-test-plan.md) | Without an iPhone, nothing is known about iOS |
| 3. Voice capture moves in | **Done here**, except the last part: `apps/mobile` and its workflow go when this app has passed the same phone tests | First native third-party code, a microphone prompt, and a store review question |
| 4. Server side of the commands | Migrations and functions from the sync design, with every league off | **The riskiest step.** The web app and commands must not both write one match; the sync design has a guard for it and switches per match |
| 5. The app goes online | Supabase sign-in, repository and sender behind the interfaces in `src/ports.ts`. `INTERNET` comes back, so `plugins/releaseWithoutInternet.js` goes. Real app identifiers | Tokens on the phone; a wrong account sending. The log already has the account on every row |
| 6. `packages/match-core` | Period, result and rotation rules move out of `src/utils`; the web imports them from there | Touches a live web app. Before anything moves: decide whether root lint and vitest should read `packages/` (yes) and Tailwind (no: `@source not "../packages"`), add Metro's `watchFolders`, and check that Vercel still installs only the root |
| 7. The web match screen sends commands | The outbox goes | Offline use in browsers is what coaches rely on today. Last, and with a way back |

Boundaries inside this folder, which keep those steps small:

- `src/domain` knows no React, no Expo and no SQL. It is what moves into the package. `recorder.ts` stays.
- `src/ports.ts` has the interfaces, `src/data` what is behind them, and `src/services.ts` alone chooses.
- Screens call the recorder and never the log.

## Decisions for the owner

1. **Who may record:** only owners for now, named referee accounts, or a right for one booking that ends by itself (what the sync design suggests)? Owners only is enough to start steps 4 and 5.
2. **Switching over:** when a league uses the referee app, does the web match screen become read-only for that match?
3. **Taking over from another phone:** the sync design lets everybody who may record that match do it. Is that right?
4. **The app's identity:** name, icon and identifier. `com.example.refereedemo` is a placeholder, and a real one is permanent once it is in a store.
5. **An iPhone for testing.** Nothing in this app or the POC has run on one.
6. **Finishing a match without signal** is not in the first version. How often does a pitch have no signal at all?
7. **Old web words:** should the web's Arabic plurals be put right too?
