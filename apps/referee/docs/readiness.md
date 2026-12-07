# Referee app: what is missing before it can replace the web match screen

Written on 2026-12-05 against `main` at 6a779ee. A plan, no code. **Updated with #99 (own goal on the match screen, A1): done.** What is built and why is in [architecture.md](architecture.md); how the two Expo projects
became one is in [one-mobile-app.md](one-mobile-app.md). "The sync design" is `docs/superpowers/specs/2026-12-04-match-sync-design.md`; its Step 2 is issue #96.

Every claim below was read in the code at the place named. Line numbers are those of 6a779ee. `npm ci && npm run check` in this folder on that commit:
typecheck and lint clean, **106 tests in 18 suites, all passing** (Node 24.15).

## In short

| Question | Answer |
| --- | --- |
| What the app records today | Clock start and pause, goal with an assist from a teammate, own goal (#99), undo of the last event, timeline. All of it offline, kept in SQLite, right after a killed app |
| What its rules know but its screen does not offer | Nothing: swap (#102) and yellow and red card with 2 or 3 minutes (#103) are on the screen. Parity-tested against the web's own code over 300 random matches |
| What neither has | Periods, extra time, goal limit, end of the match, draw rules, shoot-out, result, next match, suspension countdown and Return early, interception, the session's table |
| Can it replace the web screen for one real coach? | **Not for the record of a real evening** until the server accepts commands (sync design Step 3). Nothing may be sent before that, and Step 3 comes after #96 and a month of watching it |
| What can be done before that | A **shadow evening**: the web stays the record, the app runs beside it on a booking typed into the phone, and the two are compared afterwards. It needs batches A to D below and no server change |
| Next pull request | A2: [split `MatchScreen.tsx` into one file per question](#batch-a-record-during-play-what-the-rules-already-know), no change of behaviour: **draft #101**. Own goal (A1) is done in #99 |

## 1. Feature matrix

Columns: **Web** is the reference behaviour. **Rule** is `src/domain` here: exists, partial or missing. **Screen** is whether the referee can do it in the app.
**Tests** are this folder's. Files without a folder are in `src/`; `MTP` is `src/pages/admin/MatchTrackerPage.tsx`.

### Priority 1: own goals, cards, swaps, periods, shoot-outs, the end of a match

| Capability | Web (file:line) | Rule here | Screen | Tests | Differences that matter |
| --- | --- | --- | --- | --- | --- |
| **Own goal** | `components/GoalDialog.tsx:30-41` (a button under "Who scored?", then the player); `MTP:221-225` credits the other playing team; `utils/pitchOps.ts:56-59` stores `team_id` = the team it counts for | **Exists**: `domain/types.ts:37`, `domain/match.ts:61-62` (`otherTeam`); `domain/actions.ts` (`ownGoalAction`, #99) | **Exists (#99)**: "Own goal" under "Who scored?" and a question of its own with the Goal tap's moment (`screens/MatchScreen.tsx:124`, `128-140` after #99). Undo and timeline words existed (`match.undoOwnGoal`) | `match.check.ts` score; `webParity.check.ts` ("own", >100 times); `actions.check.ts` (8, #99) | **Team convention:** the command's `teamId` is the player's **own** team and the goal counts for the other one. The web table stores the credited team. Same meaning as sync design 6.1, which turns it round on the server. No assist, as on the web |
| **Goal with assist** | `GoalDialog.tsx:57-79`: assist from **any** player on the pitch but the scorer, own team first; `pitchOps.ts:41-53` stores the assist with that player's team | **Exists**, stricter: `match.ts:114-118` refuses an assist from the other team (`assist_not_possible`) | Exists: `screens/MatchScreen.tsx:110-130`, teammates only | `match.check.ts`, parity (other-team assists left out on purpose) | **Intentional difference.** The sync design (6.1) accepts any player but the scorer and counts the goal without an assist it can't use. The app offering teammates only is allowed there. Keep it |
| **Card** (yellow; red with 2 or 3 minutes) | `components/CardDialog.tsx:18-60`: player, colour, then minutes for red; `pitchOps.ts:61-66`; only when the league has `cards` (`MTP:530`, `MTP:665`) | **Exists**: `types.ts` `card`, `match.ts:108-113` (`feature_off`, clock not stopped) | **Draft #103**: `screens/match/Card.tsx`, suspensions in `parts.tsx` from `domain/suspensions.ts` | `match.check.ts` "leaves cards and swaps to leagues that have them"; parity (red cards with 2, 3 or no minutes) | The web saves `suspension_started_at` at the **confirm** (`pitchOps.ts:64`, `now`). The card's `occurredAt` and clock stay the **first tap**; a red card also carries `suspensionStartedAt`, the confirm, and its suspension starts then (owner's decision, 2026-12-07). Cards saved without it count from `occurredAt` |
| **Suspension countdown** | `components/SuspensionCountdown.tsx:16-19`: wall-clock time since `suspension_started_at`, default 2 minutes; at 0 it says "RETURN NOW" and stays listed until Return early (`MTP:177-179`, `MTP:515-524`) | **Missing**: nothing derives open suspensions from the events | Missing | None | **Timing in the background:** the web counts wall-clock time, so a suspension runs on while the clock is paused and between periods. The app must compute it from timestamps like its clock (no timer counts), so it is right after the background or a killed app. Whether it should follow the match clock instead is an [owner decision](#7-decisions-for-the-owner) |
| **Return early** | `SuspensionCountdown.tsx:30-36`: a direct write, not through the outbox, error ignored. Lost without signal (sync design section 3) | **Missing**: needs `suspension_end` (sync design 6.1, `target`) | Missing | None | The app does it as a command, so it is never lost. A new command type |
| **Swap** | `components/SwapDialog.tsx:21-46`: first player, then one of **another** team, any team of the booking (waiting ones too, `MTP:453-461`). Allowed with the clock **stopped** (`MTP:532` has no `disabled`), then `elapsed_seconds` is null (`MTP:277-279`). `pitchOps.ts:73-81` | **Exists**: `match.ts:64-68`, `match.ts:120-124` (`swap_outdated`, `feature_off`), no clock check, as on the web | **Draft #102**: `screens/match/Swap.tsx`, `steps.ts` `swapChoices` | `match.check.ts` swaps and undo; parity; `actions.check.ts` `swapAction`; parity of every pair against `swapOps` (#102) | Before Start the app's moment says `elapsedSeconds: 0` where the web stores null. Matters for #96's rule "recorded at the pitch carries the clock", which names goals, cards and interceptions only. Settle the `clock` of a swap before Start with Step 3's payloads |
| **Undo** | Only the last event (`utils/matchEdit.ts:10-14`, `MTP:249-269`), with a confirmation (`MTP:590-598`), also between periods (`MTP:574`). `pitchOps.ts:83-105` | **Exists**: `match.ts:92-93` (last only, as on the web), `match.ts:69-80` | Exists: `MatchScreen.tsx:104`, `131-147` | `match.check.ts` "undo" (8 tests), parity | **Swap undo order:** the app's replay also knows an undo of an earlier event, which the server will allow, and then insists that swaps are undone from the end of a chain (`match.ts:73-76`, sync design 6.5). The screen offers the last event only, so a single phone never reaches that case. The web hides undo of a card or swap when the feature is off (`matchEdit.ts:59-63`); here the features are fixed in the setup, so nothing can be recorded that would need it |
| **Start, pause** | `hooks/useMatchTimer.ts:26-27`; `components/MatchClock.tsx` | **Exists**: `match.ts` clock cases, `domain/clock.ts` | Exists: `MatchScreen.tsx:99-101` | `clock.check.ts` (5), parity of `matchElapsed` | Same arithmetic, compared. Server time is still `Date.now` (`services.ts`), see section 2 |
| **Added time** | `MatchClock.tsx:17-21`: past the period's length the clock stands still and `+mm:ss` shows; timeline per period (`components/MatchTimeline.tsx:22-26`, `utils/matchClock.ts:9-12`) | **Partial**: `clock.ts:25-27` for one period of `periodMinutes` | Exists for one period: `MatchScreen.tsx:191-213`, timeline `246-270` | `clock.check.ts` | Open extra time (`extra_time_minutes = 0`) has no limit on the web (`utils/matchFormat.ts:32-33`), so no added time. Needs the format first |
| **Periods: halves, extra time** | `matchFormat.ts:29-40` (`periodsFor`), `70-79` (`periodAfter`: extra time only when level), `61-63` (`periodSecondsAtStart`); `useMatchTimer.ts:29-40` (end and start a period); `components/BetweenPeriods.tsx`; early end asks first (`MTP:333-340`, `635-644`); the label (`matchFormat.ts:42-51`) | **Missing**. `clock.period` is always 1 (`clock.ts:14`), the setup has `periodMinutes` only (`types.ts:25`) and no format | Missing | None | Needs `period_end` and `period_start` (sync design 6.1). Events between periods are refused, as on the web (`utils/matchClock.ts:20-22`: clock stopped) |
| **Goal limit** | `matchFormat.ts:96-98`: in regular time a team at the limit makes the next step "End match", with a banner (`MTP:316-319`) and a pulsing button. **Goals are not refused** after it | **Missing** | Missing | None | Default preset "quick" has a limit of 2 (`matchFormat.ts:7`). The app must suggest, not refuse, like the web |
| **Time up, end alert, screen on** | `utils/matchScreen.ts:16`; `hooks/useEndAlert.ts` (vibrate and beep once per match, `utils/matchAlert.ts`); `hooks/useWakeLock.ts` while running (`MTP:151`) | Missing | Missing. Planned in architecture.md ("At the pitch") | None | Native: `expo-keep-awake` is a new dependency, and vibration needs Android's `VIBRATE` permission, which `scripts/check-apk.sh` refuses today |
| **Draw rules** | `utils/matchRotation.ts:45-46` (`drawGoesToPenalties`: the format has penalties, or rule `stay` in match 1), `51-63` (`decideResult`: `stay` from match 2 gives the win to team 2, the late team; `draw` lets it stand); `matchFormat.ts:100-104` | **Missing** | Missing | None | The subtle part. Port with exhaustive parity, [section 3](#3-the-pull-requests) |
| **Penalty shoot-out** | `MTP:355-368` (period 5, from a level end); `components/PenaltyShootout.tsx`: two counters with + and −, decided only when unequal (`:36`); counts live in the component (`MTP:440-441`) and **are lost on a reload** | **Missing** | Missing | None | Needs `shootout_start`. The tally must survive a killed app here; the web's does not. How it is kept is an [owner decision](#7-decisions-for-the-owner) |
| **End of the match, result** | `MTP:342-353` (`doEndMatch`), `407-438` (`finishMatch`): waits for every waiting change (`withSettledScore`, `381-404`), then `finish_match` saves result and next match together (`supabase/migrations/20261014000001_atomic_match_steps.sql:60-103`); `utils/matchClock.ts:26-35`; `components/MatchResultDialog.tsx` with `utils/matchOutcome.ts:14-45` (seven reasons) | **Missing** | Missing | None | Since 20261205000001 the server counts the score from goal events (`score_is_counted`, `:132-156`) and **a finished match can't be started again or have its clock changed** (`:160-180`). The app must mirror that: after `finish` nothing records and Start is refused. The sync design's `finish` carries the score seen and the shoot-out, and **needs signal** (6.5) |
| **Next match, rotation** | `matchRotation.ts:20-34` (`resolveMatch`: winner stays, first waiting team comes on, loser to the back; a true draw sends both off), `14-15` (`waitingQueue`); `components/NextUp.tsx`; `MTP:443-448` opens it | **Missing**. The setup has no queue | Missing. The demo's matches are fixed (`data/demo.ts:66-82`) | None | On the web swaps change `team_players` for the whole booking, so **the next match starts with the swapped teams**. A next match made on the phone must start from the last lineup, not the first. Under Step 3 the server makes the next match (`finish` has no `nextMatchId`, 6.10) |

### Then the rest

| Capability | Web (file:line) | Rule here | Screen | Tests | Notes |
| --- | --- | --- | --- | --- | --- |
| Interception | `components/InterceptionDialog.tsx`, `MTP:242-247`, `531`; `pitchOps.ts:68-70`; undoable | Missing; `interception` with `teamId` in sync design 6.1 | Missing | None | New command type. `spoken()` in `ui/controls.tsx:11` needs the 🛡️ sign of `match.interception` |
| Timeline | `utils/timeline.ts:14-48`, `MatchTimeline.tsx`: own goal on the credited side, period tags | Exists for one period | Exists: `MatchScreen.tsx:246-270` | Indirect | Period tags come with periods. Own goal shows the credited team's dot already (`match.ts:62`) |
| Scoreboard, team list | `components/MatchScoreboard.tsx`; tapping a team opens `TeamRosterSheet.tsx` with each player's goals, assists and cards | Data exists | Scoreboard exists (`MatchScreen.tsx:164-186`); roster missing | None | Low. Useful to see who is on which team after swaps |
| Next up | `NextUp.tsx`, `MTP:512` | Missing (no queue) | Missing | None | Comes with the queue in the setup |
| Session table, top players, match list | `MTP:450`, `603-609` | Missing | Missing | None | Not needed to referee. Last |
| Voice | `components/VoiceSheet.tsx`, `MTP:190-301`: hold to talk, a recogniser, confirm or save by itself, Undo toast (`698-713`) | Capture only (`src/voice`), understands nothing | Listening bar and panel | `tests/voice/**`, `voiceScore.check.ts` | Own track: [voice-experiments.md](voice-experiments.md). The app will never save a sentence without a tap |
| Waiting and refused changes | `components/SyncStatus.tsx`, the refused list of #89 | Log keeps decisions (`data/sqlCommandLog.ts`) | A count only (`MatchScreen.tsx:106`) | `log.check.ts` "answers" (8) | A screen of its own comes with sending (section 2) |
| Loading from the server, a missing match | `hooks/useMatchData.ts`, `MTP:158-165` | Demo only (`data/demo.ts`) | Demo lists | `log.check.ts` accounts | Section 2 |

### Summary by priority

| Priority | Exists (rule and screen) | Rule only | Missing |
| --- | --- | --- | --- |
| 1 | Undo, start and pause, goal with assist, own goal (#99) | Card, swap | Suspension countdown and Return early, periods and extra time, goal limit, end alert and screen on, draw rules, shoot-out, end and result, next match |
| Rest | Timeline (one period), scoreboard | | Interception, roster, next up, session table, voice understanding, refused list, server data |

## 2. Before it can replace the web screen for one real coach

**Honestly: the app cannot be the record of a real evening before the server accepts commands.** The pieces, and what each waits for:

| Needed | Depends on | State |
| --- | --- | --- |
| Every match action above | Nothing on the server | Batches A to C below |
| Sign-in with the coach's account, tokens in `expo-secure-store` | `INTERNET` back (`plugins/releaseWithoutInternet.js` goes), the app's identity and signing key (one-mobile-app.md, step 8) | Not started |
| Leagues, the open booking and its matches from the server, saved on the phone **before the first command** | Reading only. Anyone may read an available league | Not started. Possible before Step 3 as a watcher |
| Server time (`server_now`, as `src/lib/serverClock.ts`) | Reading only | Not started. Today `Date.now` |
| **Sending commands** | **Sync design Step 3**: `apply_match_commands`, the claim, the guard, `correct_match` (6.1-6.8). Step 2 (#96) is frozen for two weeks after #95, then the design asks for a month of watching before Step 3 | Nothing exists. 6.10 point 7: in a league that is off the app **watches**; it never writes tables and does not use Step 2's functions |
| Ending a match and opening the next | Step 3's `finish`, with signal | Without signal the evening stops after the first match, as on the web |
| Referees who don't own the league | Step 4 | Not started |

So the order on the server side is #96, a month, Step 3a to 3d. The app can be ready for 3d long before, but **no app pull request may send anything before 3a exists**, and none should invent the parts of the contract the design leaves open (the `finish` payload, the `clock` of a swap before Start, shoot-out kicks).

### The minimum for a real-evening pilot without server writes

A **shadow evening** is possible and worth it:

- **The web stays the record.** Somebody records the evening on the web match screen as today. One person cannot tap every goal twice, so the app is held by a second person, or the coach holds the app and a helper the web.
- **The booking is typed into the phone** before the evening: colours, names, format. No `INTERNET`, no web change, no server. It is a local booking whose ids can never be sent (D1).
- **The app plays the whole evening by itself:** periods, cards, end, shoot-out, result and the next match, with the web's rules ported and compared.
- **Afterwards** the app's evening goes out as text through the system's share sheet (React Native's `Share`, no new permission) and is compared with the booking page: scores, scorers, cards, winners, the order of matches.

What it proves: the screens at a real pitch (sunlight, gloves, hurry), the rules on real flows, a whole evening of background, locking and killing (experiment C3), and Arabic in use. What it cannot prove: anything about sending, claims, two phones or the server.

**Smaller still.** If the leagues mostly play the default preset "quick" (one period of 7 minutes, goal limit 2, rule `stay`), the pilot does not need periods or extra time: batch A, then B1, B3, C1 to C4 and D1, D2. Which presets live bookings use is a read-only question to the live data, for the owner.

## 3. The pull requests

Rules first, pure and in `src/domain`, with tests; screens after. Where the web's rule is the reference, the port is compared with the web's own file in `tests/` as `webParity.check.ts` does now. The format, result and rotation rules have small inputs, so their parity tests can try **every** combination instead of random ones.

**Before B1:** architecture.md says the first period or draw rule needed here is the moment for `packages/match-core` rather than a copy. This plan recommends the copy with exhaustive parity and the package later ([decision 1](#7-decisions-for-the-owner)). Either way, `.github/workflows/referee.yml` must list every web file a test loads: today it lacks `src/utils/matchFormat.ts`, `matchOutcome.ts` and `matchScreen.ts`.

Sizes: S under 150 changed lines, M 150 to 400, L more. "Emulator" is the Android 16 emulator with the release build, as in the README; "phone" is the Android test phone of the POC (Galaxy A23). No iPhone exists for testing.

### Batch A: record during play what the rules already know

| # | Goal | Files | Rules and tests | Screen | Emulator / phone | Risk | Size | Needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Own goal: **done, #99** | [below](#6-the-next-pull-request) | A pure builder; tests through the recorder | "Own goal" under "Who scored?" | Emulator only | Low | S | — |
| **A2** | **Split `MatchScreen.tsx` (315 lines after #99) into one file per question**, no change of behaviour. **Draft #101** | `src/screens/match/*.tsx` | None new; `npm run check` | Same | Emulator: every flow once in both languages | Low, but every later screen PR conflicts without it | S | A1 |
| A3 | Swap (draft #102) | `screens/match/Swap.tsx`, `domain/actions.ts`, words | `swapChoices(setup, state, first)`: the second player only from another team, waiting teams included; refused swap shows `swap_outdated` | Two steps as the web; allowed before Start | Emulator: swap, goal by a swapped player counts for his new team, undo, force-stop | Low | M | A2 |
| A4 | Cards and the suspension countdown (draft #103) | `screens/match/Card.tsx`, `domain/suspensions.ts`, words | `openSuspensions(state, now)` from the confirm (`suspensionStartedAt`, else `occurredAt`) and the minutes, never from a timer; undo of the card ends it; tests for background, kill, pause | Card tile when `cards` is on; yellow at once, red asks 2 or 3; countdown list, "RETURN NOW" at 0 | Emulator: 2 minutes in the background. **Phone:** 10 minutes locked, the countdown right afterwards | Low: the timing rule is decided ([decision 2](#7-decisions-for-the-owner)) | M | A2 |
| A5 | Return early | `types.ts`, `match.ts`, words, Card list | New command `suspension_end { target }` as sync design 6.1; refused when no open suspension; a second tap is the same command; parity: the web's `suspension_ended_at` | "Return early" on each line | Emulator | Medium: a new command type is permanent in the log | S | A4 |
| A6 | Interception | `types.ts`, `match.ts`, `MatchEvent`, words, `controls.tsx` | New command `interception { playerId, teamId }`; undoable; parity with `interceptionOps` and `findLastUndoable` | Tile and one question | Emulator | Low | S | A2 |

### Batch B: the match format and periods

| # | Goal | Files | Rules and tests | Screen | Emulator / phone | Risk | Size | Needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | The format in the setup, and the period rules | `types.ts` (`format`, `queue`), `domain/format.ts`, `data/demo.ts` (one booking per preset), `tests/formatParity.check.ts`, `referee.yml` paths | Port `periodsFor`, `periodAfter`, `periodLength`, `periodLabelKey`, `nextStep`, `matchScreen`; compare with the web's files for every preset and custom format × period 1-5 × level or not × clock state × goal limit | None | None | Medium: the copy can drift; the exhaustive test is the guard | M | — (parallel to A) |
| B2 | End and start periods, extra time | `types.ts`, `match.ts` (`period`, `periodSeconds`), `clock.ts`, `screens/match/*`, words | Commands `period_end`, `period_start { period }`; replay keeps the times of ended periods as `periodSecondsAtStart` does; events refused between periods; parity of the clock fields with `useMatchTimer` over random flows | Period label, End period with the early-end question, the break card, Start next period; added time per period, none in open extra time | Emulator: a halves match through extra time; force-stop in the break | Medium | L | B1, A2 |
| B3 | Goal limit and time up | `screens/match/*`, words | Uses B1's `nextStep`; test that goals after the limit are **not** refused | Banner and the step button as the web (`MTP:306-319`) | Emulator | Low | S | B1 |
| B4 | Screen stays on, vibration at the end | `package.json` (`expo-keep-awake`), `app.json`, `scripts/check-apk.sh` (`VIBRATE`) | Pure: when to keep awake and when to buzz, once per match as `useEndAlert` | None new | **Phone:** screen on for a whole period; buzz with the screen off | Medium: native build on Windows, a new permission | S | B3 |

### Batch C: the end of a match

| # | Goal | Files | Rules and tests | Screen | Emulator / phone | Risk | Size | Needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | Result and rotation rules | `domain/result.ts`, `domain/rotation.ts`, `tests/resultParity.check.ts`, `referee.yml` | Port `decideResult`, `drawGoesToPenalties`, `describeOutcome`, `resolveMatch`, `waitingQueue`, `finishedMatchFields`; compare with the web for every format × scores 0-4 × match number 1-3 × period 1-5 × queue of 0-4 teams | None | None | **High** if wrong: the wrong team goes off. The exhaustive test is the guard | M | B1 (parallel to A) |
| C2 | Shoot-out | `types.ts`, `match.ts`, `screens/match/Shootout.tsx`, words | Command `shootout_start`; the tally survives a killed app ([decision 3](#7-decisions-for-the-owner)); decided only when unequal, as the web | Two counters, Confirm | Emulator: force-stop mid shoot-out, counts still there | Medium | M | B2, C1 |
| C3 | Finish and the result | `types.ts`, `match.ts`, `screens/match/Result.tsx`, words | Command `finish` with the score seen and the shoot-out; refused unless `nextStep` allows it; after it **every** command is refused and Start can't restart the match, as 20261205000001 does on the server | Result as `MatchResultDialog`: winner, reason, next pairing as expected; the match read-only | Emulator: every reason of `describeOutcome` once | Medium: the `finish` payload is not fixed in the sync design yet; it stays local until it is | M | C1, C2, B3 |
| C4 | The next match on the phone (local bookings only) | `domain/rotation.ts`, `data/localBooking.ts`, Matches screen | The next setup from `resolveMatch`, starting from the **last lineup** of the match before; tests with swaps across matches | Continue opens it; the list shows the evening in order | Emulator: a 3-team evening of 4 matches | Medium | M | C3 |

### Batch D: the shadow evening

| # | Goal | Files | Rules and tests | Screen | Emulator / phone | Risk | Size | Needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | A booking typed on the phone that can never be sent | `data/localBooking.ts`, `data/delivery.ts`, `screens/NewBooking.tsx`, words | Ids in a namespace of their own (`local:`); `deliver()` never hands such commands to a sender: a test with a sender that fails if it gets one; the setup is saved **before** the first command | Colours, one name per line, a preset | Emulator: type a booking at 200% text in Arabic | **High** if the guard fails later: invented matches reach the server. The test stays forever | M | C4 |
| D2 | The evening as text | `domain/summary.ts`, Matches screen | Pure text from the log: per match score, scorers, assists, cards, winner and reason; tests in both languages; no sound and nothing else | Share through the system sheet | Emulator: share to a notes app | Low | S | C3 |
| D3 | Maestro on the emulator in CI | `.maestro/*.yaml`, `referee.yml` | Record, force-stop, reopen, in both languages, as architecture.md plans | — | CI emulator | Medium: slow and flaky jobs | M | A3 at least |
| — | **The pilot itself**: C3 of voice-experiments.md and the comparison with the booking page | A results pull request, documents only | — | — | **Phone**, a real evening | The coach's evening; the web stays the record | — | D1, D2 |

### Batch E: real data (waits for the server and the owner)

| # | Goal | Needs | Risk | Size |
| --- | --- | --- | --- | --- |
| E1 | Server time, sign-in, the coach's leagues and open booking, read only; the app watches a league that is off | `INTERNET` back, identity and signing (one-mobile-app.md step 8), owner's go-ahead | High: tokens on the phone; the end of the OS-enforced "nothing leaves the phone" (one-mobile-app.md, "What a real release still needs") | L |
| E2 | Sending, the claim, answers, the list of refused and long-deferred commands with Copy and Discard | **Step 3a/3b live**, sync design 6.2-6.4 | High: a wrong answer handling loses goals. Tests with every HTTP status, as 6.2 lists | L |
| E3 | Another phone records: read-only, Take over | Step 3 | Medium | M |
| E4 | Voice: a recogniser behind hold to talk, always confirmed | R1 to R3 of voice-experiments.md | Medium | L |

### What can run in parallel

- **Domain lane:** B1 and C1 touch only new files in `src/domain` and `tests` (and `types.ts` for the format). They can start at once, beside A.
- **Screen lane:** A1, A2, then A3, A4 and A6 in parallel once A2 has split the screen. A5 after A4.
- B2, C2 and C3 add command types to the same union in `types.ts` and the same `switch` in `match.ts`: one at a time.
- D1 and D2 after C3/C4. D3 any time after A3.
- E waits.

### Where the app should differ from the web on purpose

| | Web | App | Why |
| --- | --- | --- | --- |
| Assist | Any player on the pitch | The scorer's teammates | Sync design 6.1 allows it; fewer wrong taps |
| Own goal team | Table stores the credited team | Command stores the player's own team | Sync design 6.1; the team at the tap can't be found later |
| Moment of an event | Clock at the tap, `created_at` at the confirm | Both at the first tap | A double tap is one command |
| Return early | Direct write, lost without signal | A command | Nothing is lost |
| Shoot-out tally | Lost on reload | Kept on the phone | A killed app loses nothing |
| A finished match | Navigates on to the next | Read-only; Start refused | Mirrors 20261205000001 |
| Saving a spoken action | Can save by itself | Always a tap | one-mobile-app.md |

## 4. Model and effort per batch

| Pull requests | Model, effort | Why |
| --- | --- | --- |
| A1, A2, A3, A6 | Sonnet, medium | Screens over rules that exist and are parity-tested |
| A4 | Sonnet, high | Time derived from timestamps, background and kill cases |
| A5, B2, C2, C3 | Opus, high | New permanent command types and replay state; must fit the sync contract |
| B1, C1 | Opus, high | Safety-critical rule ports; the exhaustive parity design is the work |
| B3, B4 | Sonnet, medium | Small screen work; B4 is mostly a native build check |
| C4 | Opus, medium | Rotation with lineups carried over; small but easy to get wrong |
| D1 | Opus, high | The guard that local matches are never sent |
| D2 | Sonnet, low | Text from the log |
| D3 | Sonnet, high | CI emulator jobs need patience with flakiness, not deep logic |
| E1, E2, E3 | Opus, high | Accounts, tokens, the server contract |
| Documents and pilot results | Sonnet, low | Writing what was seen |

## 5. Risks

1. **The server timeline.** Real recording waits for #96, a month of watching, and Step 3, which is the large step of the sync design and not built in its present form. The app can be finished long before it is useful for real data.
2. **Two copies of the rules.** Format, result and rotation ported here can drift from the web. Exhaustive parity tests and the right paths in `referee.yml` are the guard; `packages/match-core` ends it later.
3. **Commands saved before their contract exists.** `finish`, `period_*`, `shootout_start`, `suspension_end` and `interception` are named in the sync design, but some payloads are not fixed. A command on the disk is never rewritten. Local bookings are never sent, so their commands do no harm; for real matches the payloads must be settled with Step 3 before E2.
4. **Local bookings reaching a server.** D1's guard and its test must outlive every later change of `deliver()`.
5. **`MatchScreen.tsx` as a conflict point.** A2 first.
6. **Background time.** Clock and suspensions must come from timestamps. Only a phone shows whether Android keeps the screen on and buzzes as asked (B4).
7. **Evidence from an emulator.** Every flow so far was seen on an emulator; one Android phone is available, no iPhone.
8. **Native changes on Windows.** New native dependencies hit the long-path problem described in architecture.md; `expo-keep-awake` is small, but it needs a native build.

## 6. The next pull request

**Done in #99.** Everything below was delivered as written: `npm run check` went from 106 to 114 tests, the shared-words floor from 36 to 40, and the emulator acceptance passed in Arabic and English (see #99). The next pull request is A2, the split of `MatchScreen.tsx` in batch A. The scope is kept here as the record of what A1 was.

**Referee app: own goal on the match screen.** The rule (`match.ts:61-62`), its parity (`webParity.check.ts`) and its undo and timeline words exist. Nothing new is stored: `own_goal` is a command type of `v: 1` already.

**Scope**

- Under "Who scored?" a button "Own goal" (`goal.ownGoal`), as `GoalDialog.tsx:48-50`, shown when a playing team has players.
- It opens a question of its own, `{ kind: 'ownGoal'; moment }`, with the **same moment** as the Goal tap: title `goal.whoOwnGoal`, the hint `goal.ownGoalHint`, the players of both playing teams (`PlayerButtons` without `teammatesOf`), "Back" (`goal.notOwnGoal`) to "Who scored?" with the same moment, and Cancel to the match.
- Tapping a player records `own_goal` with `teamId` = the team the player is in now (`state.lineup`), through `recorder.record(action, moment)`. Refused or not saved: the same messages as a goal.
- The phone's Back on that question goes to "Who scored?"; on "Who scored?" it goes to the match, as now.
- No assist, no voice, no change of the log, the domain rules or the timeline.

**Files**

| File | Change |
| --- | --- |
| `src/domain/actions.ts` (new) | `goalAction(state, scorerId, assistId?)` and `ownGoalAction(state, playerId)`: the `Action` with the player's current team, or null if he is in no team. Pure, no React |
| `src/screens/MatchScreen.tsx` | The step, the button, the question, Back; `recordGoal` uses `goalAction` |
| `src/i18n/en.ts`, `src/i18n/ar.ts` | `goal.ownGoal`, `goal.whoOwnGoal`, `goal.ownGoalHint`, `goal.notOwnGoal`, **word for word** from `src/locales/{en,ar}.json`. The parity test checks it |
| `tests/actions.check.ts` (new) | Below |

**Tests** (`tests/actions.check.ts`, with `helpers.ts`)

1. An own goal by a green player counts 1 for blue and 0 for green.
2. After a swap of that player to blue, his own goal counts for green: the team at the tap.
3. `ownGoalAction` for a player of the waiting team gives the team he is in, and the recorder refuses it as `player_not_playing`, saving nothing.
4. Before Start it is refused as `clock_not_running`; while paused it is recorded.
5. The same moment recorded twice is one own goal (a double tap).
6. Undo of it brings the score back, and `lastUndoable` before the undo is that own goal.
7. `goalAction` gives what the screen recorded before (one case with assist, one without), so the refactor changes nothing.

**Acceptance**

- `npm run check` passes; the count goes up from 106 by the new tests; the shared-words test counts 4 more keys.
- `referee.yml` passes; its native jobs are skipped (TypeScript only), and the APK permission list is unchanged.
- On the emulator, in Arabic and in English: Start, Goal, Own goal, a green player: blue +1; the timeline says "Own goal" with the player and blue's dot; Undo names it and takes it back.
- Back from the own-goal question returns to "Who scored?", and once more to the match.
- `am force-stop` right after the tap on the player: the own goal is there at the next start with the time of the Goal tap.
- 360 × 640 dp, text at 200%: title, hint and every player reachable.
- Not needed: a phone. Model: Sonnet, medium.

## 7. Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Format, result and rotation rules: copy with exhaustive parity now, or `packages/match-core` first (architecture.md "Later (b)")? | **Copy now, the package later.** The package touches the live web app; the exhaustive test makes a drift visible |
| 2 | A red-card suspension counts wall-clock time (as the web) or match time (stops with the clock)? | **Decided (2026-12-07): wall-clock time, as the web,** from the confirm of the card. One rule on both screens |
| 3 | Where the shoot-out tally lives until `finish` | **A draft on the phone, not a command,** unless the server's history should show each kick; then a command type has to join the sync design first |
| 4 | A shadow evening: a booking typed on the phone, the web as the record, a second person | **Yes**, after batch D. It is the only real test before Step 3 |
| 5 | Which formats do live bookings use? | Ask the live data (read only). If mostly "quick", periods and extra time can wait |
| 6 | Interception in the app | Yes, but after priority 1 |
| 7 | `expo-keep-awake` and the `VIBRATE` permission | Yes; the permission list changes in the same pull request |
| 8 | The `clock` of a swap before Start (web: null) | Settle it in the Step 3 payloads; the app sends what the design says |
| 9 | Should the app ever show the session's table? | Not before the pilot |
