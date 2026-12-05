# One mobile app: how two Expo projects become one

Written on 2026-12-05. "The POC" is `apps/mobile` (pull request #91, final commit `01af935`). "This app" is `apps/referee` (pull request #93, and this one on top of it).
"The sync design" is pull request #92. What is built and planned inside this app is in [architecture.md](architecture.md); the experiments are in [voice-experiments.md](voice-experiments.md).

## In short

| Question | Decision |
| --- | --- |
| Which app survives | **This one.** It has the match, the storage, the languages and the screens. The POC has one question and one screen |
| What the POC becomes | Its capture code is here, with its tests. Its phone results are in [docs/poc](poc/device-test-plan.md), word for word. Nothing new is built there |
| When it is removed | **When C1, C2 and C8 of [the experiments](voice-experiments.md#the-experiments) have passed on the Galaxy A23 with a build of this app.** They did on 2026-12-05, with the APK of `24c6251` ([results](voice-experiments.md#results-of-part-1)): the event has come, and closing #91 is the owner's decision. And at the latest two weeks after this pull request is merged, whatever the tests say: the POC's last commit stays readable in its pull request |
| How it is removed | Recommended: **#91 is never merged.** It is closed at that event. If it has been merged by then, one pull request deletes `apps/mobile/**` and `.github/workflows/mobile.yml` and nothing else |
| Final folder and name | `apps/mobile`, shown as "Score Leader". The rename is one pull request of its own, together with the real identifiers, before the first build that goes to anybody's own phone ([step 8](#the-order)) |
| Voice, first version | Hold to talk, always confirm. Continuous listening stays an experiment |
| What goes to a server | Nothing yet. The server side does not exist |

## The end state

One React Native and Expo app for Android and iPhone, Arabic first:

- **Capture:** the engine from the POC behind its interface, replaceable, with its measurements.
- **Match rules:** today a small reducer here, compared with the web app's code by tests. A shared package `packages/match-core` when the first of the conditions in [architecture.md](architecture.md#the-web-apps-rules) is met.
- **Storage:** commands in SQLite, only ever added. Buttons and voice write through the same one function.
- **Server:** Supabase, through the one function of the sync design's third step, once it exists. Never direct table writes.
- **One workflow**, one set of scripts, one set of documents.

Why `apps/mobile` and not `apps/referee`: the user is a coach who referees, and the app will show him more than the referee's job. Beside a web app, "mobile" is what people look for. Why not now: the POC sits on that name,
every open pull request here would conflict, and the name of the folder, the app and the store identifier should change once. Both folders are at the same depth, so the tests' paths to the web app stay right.

## What moves, and how

State: **done** = in this pull request. Sources are at `01af935`; the code there has not changed since `5a7a218`, which the commits name.

| In the POC | Decision | Here | Tests | Risk |
| --- | --- | --- | --- | --- |
| `src/engine/types.ts` | Moved as it is. Done | `src/voice/engine/types.ts` | With the session | None |
| `src/engine/audioApiEngine.ts` | Adapted: the notification's words come from the app; an error in a callback does not get out. Done | `src/voice/engine/audioApiEngine.ts` | None without a phone, as in the POC. Emulator run | The library is the first foreign native code in this app. Its open reports: [1416](https://github.com/software-mansion/react-native-audio-api/issues/1416) Samsung with a second recorder, [1209](https://github.com/software-mansion/react-native-audio-api/issues/1209) iPhone and Bluetooth |
| | New: loads the library at the first Start | `src/voice/engine/lazyEngine.ts` | `listening.check.ts` | Small. It keeps a broken library away from the start of the app |
| `src/session/voiceSession.ts` | Adapted: problems are codes instead of English sentences, and can be dismissed. Done | `src/voice/session/voiceSession.ts` | All 15 moved, one added | Low |
| `src/diagnostics/*` | Moved; `banner.ts` became `src/voice/status.ts` with texts in two languages. Done | `src/voice/diagnostics/` | All moved | None |
| `src/permissions.ts` | Adapted: what can be tested is in `access.ts`. Done | `src/voice/permissions.ts`, `access.ts` | Added | iPhone: never run |
| `src/phone.ts` | Moved as it is. Done | `src/voice/phone.ts` | None, as in the POC | None. Two text files beside the database, never in it |
| `src/voiceTest.ts` | Adapted: gets everything from outside. Done | `src/voice/listening.ts`, `openListening.ts` | Added; it had none | Low |
| `src/VoiceSessionScreen.tsx` | **Dropped.** A laboratory screen. Its share button is behind a gesture | `VoicePanel`, `ListeningBar`, `MeasurementsScreen` | Emulator | None |
| `app.json`: plugin settings, permissions | Moved, with this app's texts, the microphone question in Arabic too. Done | `app.json` | `check-apk.sh`, the iOS job | The app had no permission at all before. Now it has the microphone's |
| `plugins/releaseWithoutInternet.js` | The same file was here already | `plugins/` | `check-apk.sh` | Goes when the app goes online |
| `expo-dev-client` | Dropped. A development build works without it | | | None |
| `scripts/check-apk.sh` | Moved, with this app's list and SQLite. Done | `scripts/` | Runs in the workflow | None |
| `scripts/locked-screen-test.ts`, `adbOutput.ts` | Moved, with this app's identifier. Done | `scripts/` | Moved | None |
| `.github/workflows/mobile.yml` | Its two native jobs are copied into `referee.yml`. Done. The file itself goes with the POC | `referee.yml` | Its runs | Until then both run, each only for its folder |
| `docs/findings.md`, `docs/device-test-plan.md` | Kept word for word, with a box on top. Done | `docs/poc/` | | None. **The phone results survive the removal** |
| `README.md` | Dropped. What is worth keeping is in the two documents | | | None |
| The screenshots and raw reports of the runs | Never were in the repository. Their numbers are in the documents | | | If the raw files are wanted, the owner keeps them privately |

**So nothing is left in the POC that this app needs.** What is left is its role as a known good build: if a run here fails, the same run with the POC's APK says whether it is the phone or the app. That is the only reason to wait with the removal, and the event above ends it.

### What does not carry over

A result belongs to the build it was measured with. This app has SQLite, another screen, more memory, a new identifier and another battery history. So on a phone:

- **Repeat briefly:** screen off (C1), battery saver with a timer (C2).
- **New, because of the match:** the app killed right after a goal (C8), a whole evening of matches while listening (C3).
- **Never done anywhere:** calls, Bluetooth, other recorders, a pocket, three times in a row, other phones, an iPhone.

## The order

Each step is one pull request that can be merged and left alone. Nobody has to wait for a later one.

| # | Step | Needs | Proves |
| --- | --- | --- | --- |
| 1 | #93, this app's first slice | | Rules, command log, Arabic on an emulator |
| 2 | **This one:** capture inside the app, the two native builds, this plan. After #93 is merged its base becomes `main` | 1 | It compiles for both systems, the APK has exactly the expected permissions, and recording a match while listening works on an emulator |
| 3 | Run C1, C2 and C8 on the Galaxy A23; a pull request with the results only. **Done on 2026-12-05: all three passed** ([results](voice-experiments.md#results-of-part-1)) | 2, the owner's phone | The POC's result holds for this app, in these three short runs |
| 4 | **The POC goes** (see above) | 3, or two weeks after 2 | One app |
| 5 | Headset and music, C4 and C5. If music suffers, the app chooses the phone's microphone | 2, a headset | The behaviour with earphones in |
| 6 | The match screen is completed: own goal, cards, swap, end of period (architecture.md). Then C3, a real evening beside the web app | 1 | It can replace the web match screen for one person |
| 7 | An iPhone, when there is one: C1, then the rest | 2, an iPhone | Anything at all about iOS |
| 8 | **Rename and identity:** folder `apps/mobile`, name, icon, identifiers, signing, privacy text | 4, the owner's decisions | A build that may go to other people's phones |
| 9 | Server side of the commands, every league off | #92 decided | Commands are accepted, and the web app is undisturbed |
| 10 | The app goes online: sign-in, matches, sending. `INTERNET` comes back | 8, 9 | The first real match |
| 11 | Recognition: R1 to R3, then a recogniser behind hold to talk | 2; R1 needs nothing | Whether voice is worth it |

Steps 3 to 7 can change places. #92 is a design and blocks nothing before step 9. What it asks of this app ([its section 6.10](https://github.com/codorasoft/Score-Leader/pull/92)) is either in #93 already (the team in the command, the number that means nothing) or belongs to step 10.

**The workflows.** `referee.yml` now does everything `mobile.yml` does, for this folder. After step 4 there is one. At step 8 it is renamed with the folder. It must never be a required check as it is: it does not start for web changes, and they would wait for ever.

## From sound to the log

```
 microphone ─► CaptureEngine ─► Recogniser ─► Interpreter ─► "Is this right?" ─► MatchRecorder.record() ─► SQLite
              (built)          (later)        (later)        a tap, always        (built)                  (built)
```

| Between | What passes | Interface | Without a phone |
| --- | --- | --- | --- |
| Library → app | Pieces of 100 ms, 16 kHz, mono | **Built:** `CaptureEngine`, `AudioChunk`, `EngineEvent` in `src/voice/engine/types.ts` | Yes, with a fake engine: start, stop, interruption, death, double taps |
| Capture → recogniser | The same pieces, between press and release | Planned: `Recogniser { begin(language, names); add(chunk); end(): Promise<Heard>; cancel() }`. `VoiceSession` already hands every piece to one function; today that function measures and drops it | Its errors and time limits, with a fake. Its hearing only with real sound |
| Recogniser → interpreter | Text: `Heard { text, alternatives, final, end }`, the web app's shape (`src/lib/speech.ts`) | Planned. A pure function: text, players, state of the match → `Suggestion` | **Completely.** It is text to text: the list of 67 sentences and the score tool are there for it |
| Interpreter → referee | `Suggestion`: an action with players, a question ("which Mohammad?"), or nothing. Never a command | Planned, as a step on the match screen like "Who scored?" | What it says, yes. Whether he reads it, no |
| Referee → log | An `Action`, with the `Moment` from when the button was pressed | **Built:** `MatchRecorder.record()`, the only way in, for buttons too | Yes |

What follows from it:

- **The capture folder has no way to the match.** Nothing in `src/voice` imports the rules, the storage, the recorder or anything that opens a connection; a test reads the imports. The interpreter will live outside that folder and be the only thing that knows both languages.
- **Everything left of the confirmation can fail without a trace in the match.** A crash of the audio library closes the app, since it is one process. The log survives that, as it survives a killed app.
- **Replaceable:** the capture library (one file), the recogniser (one interface; a recogniser that insists on its own microphone replaces capture and recogniser together), the interpreter (rules on the phone, or the web app's `voice-command` function when the app is online).
- **Not replaceable:** the tap. The web app can save a clear sentence by itself. This app will not.
- **Heavy work does not belong on the JavaScript thread.** It draws the clock and takes the taps. Measuring a piece of sound is cheap; a model has to run natively.

### Continuous listening, or hold to talk

| | Hold to talk | Continuous |
| --- | --- | --- |
| Privacy | The referee's sentence, when he wants it | Everybody on the pitch, all evening, some of them children. Legal questions about consent differ by country and were **not** examined here |
| Battery | None worth mentioning | Capture alone: 5 points in 4 h 43 min on the A23, in whole percents, with the POC. A recogniser on top is unknown and surely more |
| Errors | The sentence has a start and an end | Needs a way to tell commands from shouts. Every false alarm costs a look at the phone |
| The phone | App in front. No background service needed | Microphone service with a notification on Android, background audio on iPhone |
| Stores | One permission question | A declaration with a video for Google, questions from Apple |
| What the referee does | Takes the phone out, which he does for the clock anyway | Nothing, until it was wrong |

**Decision: hold to talk first.** It is enough to find out whether recognition works at the pitch, and every part of it is needed for the other one too. Continuous listening comes only if R1 to R3 pass, at most one false alarm in ten minutes is shown, and the owner has settled what players and parents are told.
Until then the app's Start listening is what it says: it listens, measures and drops. If hold to talk is all that is ever built, the service, the notification permission and the iOS background mode **go out again**: permissions nobody needs are a store question for nothing.

## What a real release still needs

Read on 2026-12-05 from the linked pages. Nothing was registered, bought or sent.

**`INTERNET` comes back with the sync.** Today the system refuses every connection of the Android release build, so "no sound leaves the phone" is enforced and not promised. On the day it comes back the sentence is only as good as the code. What replaces the lock:

- the capture folder stays without any network code, and the test that reads its imports stays;
- the app talks to one address, and what it sends is a list of commands: text with ids, in one file that can be reviewed;
- `check-apk.sh` has `INTERNET` in its list from then on, and every other new permission still fails it;
- **a cloud recogniser breaks the promise.** Then the panel, the notification, the microphone question and the store forms change first, and the recogniser second.

**Google Play.**

- A foreground service of the type microphone has to be [declared](https://support.google.com/googleplay/android-developer/answer/13392821) with a description, what happens if it is interrupted, and a link to a video in which the user starts the microphone. It may start only [while the app is on the screen](https://developer.android.com/develop/background-work/services/fgs/service-types), never at boot. The app does it that way.
- Data safety: "collect" means [sending data off the phone](https://support.google.com/googleplay/android-developer/answer/10787469). Sound that is only used on the phone is not declared. A privacy policy is needed even then.
- New apps have to [target Android 16](https://support.google.com/googleplay/android-developer/answer/11926878) since 31 August 2026. The POC's build did, and this one has the same SDK.
- A personal developer account made after November 2023 needs a [closed test with 12 people for 14 days](https://support.google.com/googleplay/android-developer/answer/14151465) first.

**Outside the store.** Android is introducing [developer verification](https://developer.android.com/developer-verification): since 30 September 2026 for some stores in four countries, worldwide in 2027. For an APK that is handed round there are free accounts for up to 50 devices. The test APK on GitHub is affected at some point.

**Apple.**

- Background modes may only be used [for what they are meant for](https://developer.apple.com/app-store/review/guidelines/) (2.5.4). The text of the rule names audio playback and not recording; recording with the mode `audio` is Apple's [documented way](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/record). A reviewer may ask, and "it only listens and does nothing" is **not** an answer that passes. So there is no store build with the microphone before recognition works.
- Recording needs consent and a visible sign (2.5.14). The bar and iOS's own sign are that.
- Sending personal data to others, "including with third-party AI", needs explicit permission first (5.1.2). That covers a cloud recogniser and the web app's `voice-command` function, which sends names and the sentence to Claude.
- [Data used only on the phone](https://developer.apple.com/app-store/app-privacy-details/) is not "collected". The audio library brings no privacy manifest (seen in the POC); to be checked before a store build.

**The privacy text** (owner, and a lawyer where it counts): what the microphone is for, when it is on, that no sound is kept or sent, what is sent about matches and players, for how long, how to have it deleted, and a paragraph about children. It has to be true on the day it is published, so it belongs to steps 8 and 10.

**Crashes, without sound and names.** Start with what the stores give without any code of ours: [Android vitals](https://support.google.com/googleplay/android-developer/answer/9859174) and the [Crashes organizer](https://developer.apple.com/documentation/xcode/acquiring-crash-reports-and-diagnostic-logs) of Xcode. They bring a stack and the error's message, so the rule for our code is: **no name, no sentence and no sound in an error message.**
A crash service is a later decision. It is a server that gets data, and by default such services like to take screen texts and console lines along; this app prints its measurements to the console. If one comes: ids only, no console, no screen content, off until the referee allows it.

**Updates.** [EAS Update](https://docs.expo.dev/eas-update/introduction/) replaces JavaScript without a store; native code, permissions and the SDK still need a new build. It costs by monthly users and needs `INTERNET`. Two things of this app speak for waiting until after step 10: an update must never arrive during a match,
and a file that a newer version has written is refused by an older one (`prepareDatabase`), so going back after a change of the database locks the referee out of his match. First version: store updates only.

**Signing.** Today's APK has Expo's public debug key: anybody can make an update for it. For a store: Google keeps the app key, and the owner keeps an upload key that is never in this repository; Apple's needs the paid programme. An app with another key has to be uninstalled first, **and that deletes its matches**. So the real key comes before the first real match.

## What changes in the other pull requests

- **#93: nothing.** It can be merged as it is. This pull request changes its voice panel, its README and the workflow on top.
- **#91: no code and no document.** Recommended follow-up, by whoever owns it: a first line in its description that the code has moved here and that it will be closed and not merged, with the event from the first table.
- **#92: nothing.**

## Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Close #91 without merging it? | **Yes**, at the event above. Merging it would put an app on `main` only to delete it |
| 2 | Name and folder | `apps/mobile`, "Score Leader", at step 8 |
| 3 | Identifier, for ever once it is in a store | One for both systems, under a domain or name you keep, such as `com.codorasoft.scoreleader`. Check that it is free before step 8 |
| 4 | Continuous listening | Not for the first version. If never, take the background permissions out again |
| 5 | Headset connected: whose microphone? | Decide after C5. Probably the phone's, so music stays good |
| 6 | Start listening only with notifications allowed? | Keep it: without them the phone can hide that the microphone is on |
| 7 | A recogniser in the cloud | Only if the ones on the phone fail the limits. It costs money, a server part, and the promise that no sound leaves the phone |
| 8 | Who reads the 67 sentences and corrects them? | Somebody who referees in the dialect. An hour |
| 9 | A SIM card and a headset for the test phone, an iPhone | The first two for C4 to C7. Without the third nothing can be said about iOS |
