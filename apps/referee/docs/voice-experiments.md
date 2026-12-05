# Voice: the next experiments

Two questions that must not be mixed up:

| | Question | Where it stands on 2026-12-05 |
| --- | --- | --- |
| **Part 1, capture** | Does the sound reach the app, for a whole match, whatever the phone does? | Yes on one Android phone, for what was tried: with the POC build, and with this app's build in C1, C2 and C8 ([results](#results-of-part-1)). Nothing on an iPhone, and no real evening (C3) |
| **Part 2, recognition** | Is what the referee said understood? | **Not one sentence has been tried.** The app has no recogniser |

**The POC's results say nothing about recognition.** 100% of the audio means that the numbers arrived. Whether a person, or a program, could make out a name in them
with five-a-side going on around is not known.

Nothing in this document has been run unless it says so. The limits are set before the runs and are not moved afterwards; to change one, write down why.

## Part 1: capture

### What the POC showed, and what that is worth here

One Samsung Galaxy A23 (Android 14), release build of `apps/mobile`, 4 and 5 December 2026. Source: [poc/device-test-plan.md](poc/device-test-plan.md#results), from pull request #91 at `01af935`.

| Passed there | Audio received | With this app |
| --- | --- | --- |
| Screen off for 2 h 3 min, and for 4 h 43 min | 100%, longest quiet 0.1 s | C1 briefly, C3 for the long version |
| Battery saver on, 20 min, a timer ringing | 100% | C2, briefly |
| A video app and the browser in front, 4 min | 100% | Part of C3 |
| Two short interruptions of unknown cause, inside the 4 h 43 min | Nothing lost | No test of its own |

Not run there: calls (the phone has no SIM card), Bluetooth, other recorders, the assistant, a pocket, other phones, an iPhone.

They have to be repeated because the app is another one: SQLite writes, a screen that redraws four times a second, more memory, another identifier and so another battery history
with Samsung. The capture code and the library are the same, so one short run each is enough to see whether something broke, plus one long run under real use.

### How every run goes

Use the APK from GitHub ("Artifacts" of the workflow "Referee app") or a release build of your own. Never a development build. It is signed with a public test key, so it is for a test phone only.

**Start:** open a match, scroll down to "Voice", allow what it asks for, press **Start listening**. The red bar at the bottom says "Sound is arriving".
**End:** press **Stop listening**, hold the word **"Voice" for three seconds and let go**, press **Share as text**, and send the text to yourself. It has numbers and times, no sound and no names.

With a computer on adb, `npm run test:locked -- --minutes 15 --serial <phone>` does the locked part and collects Android's side too.

**What is measured by itself, in every run:** share of the time with audio, longest quiet, zeros, gaps (late or lost), JS timers, both clocks, app states, interruptions, route changes with the kind of microphone,
battery, whether battery saver was on, and how the last session ended if the phone closed the app.

**The limits, for all of them unless it says otherwise** (the POC's):

| | Pass | Fail |
| --- | --- | --- |
| Audio received | 99% or more | under 95% |
| Longest quiet | 2 s or less | over 10 s |
| Zeros while there was sound | none | any run over 2 s |
| The match | Every goal that was tapped is there once, with the right time | Anything else |
| After Stop | Notification and the phone's microphone sign gone within 5 s | Either stays |

Between pass and fail: run it again and look at the minutes. One failure counts more than two passes.

### The experiments

Play a radio or a podcast about two metres away in all of them: a muted microphone looks like a quiet room.

**C1. Screen off, 15 minutes.** Status: **passed** on the Galaxy A23 on 2026-12-05, locked for 45 minutes instead of 15 ([results](#results-of-part-1))

- *Hypothesis:* the capture code behaves in this app as it did in the POC.
- *Setup:* charger out, battery saver off, Samsung's battery setting for the app left as it is.
- *Steps:* 1. Start listening. 2. Record one goal. 3. Press the side button and put the phone down for 15 minutes. 4. Unlock, look at the bar, wait ten seconds. 5. Stop and share.
- *Pass:* the limits above.

**C2. Battery saver, 20 minutes.** Status: **passed** on the Galaxy A23 on 2026-12-05, locked for 28 minutes instead of 20 ([results](#results-of-part-1))

- *Hypothesis:* battery saver does not stop a microphone service that was started on the screen.
- *Setup:* as C1, with battery saver on.
- *Steps:* 1. Set a timer for 5 minutes. 2. Start listening. 3. Press the side button. 4. When the timer rings, stop it without opening the app. 5. After 20 minutes unlock, stop and share.
- *Pass:* the limits above, and "Interruption ended" in the log after the timer.

**C3. A real evening, 90 minutes or more.** Status: **not run, on no build.** The most important one

- *Hypothesis:* listening and recording matches do not disturb each other under real use.
- *Setup:* battery below 100%, no charger, the phone in the hand and the pocket as always. A second person keeps the score on paper.
- *Steps:* 1. Start listening at the first kick-off. 2. Use the app as a referee would: clock, goals, undo, lock, unlock. 3. Open another app for a few minutes in between. 4. At the end compare score and goals with the paper. 5. Stop and share.
- *Pass:* the limits above, and the battery loses less than 15 points per hour. Three evenings in a row, before anybody relies on it.

**C4. A Bluetooth headset connects and disconnects.** Status: **not run**

- *Hypothesis:* on Android the recording moves to the headset by itself and back to the phone, with a gap of a few seconds at most (read in the library's source, never seen).
- *Setup:* a headset that was paired before, switched off.
- *Steps:* 1. Start listening. 2. After a minute switch the headset on, and wait two minutes. 3. Lock the phone for two minutes. 4. Switch the headset off, and wait two minutes. 5. Unlock, stop and share.
- *Also measured:* each "Audio route changed" line with the kind of microphone before and after.
- *Pass:* every quiet at a change is 5 s or less, the bar says the truth within two seconds, and audio goes on without touching the phone. *Fail:* no audio until somebody opens the app.

**C5. Which microphone, and what happens to music.** Status: **not run**

- *Hypothesis:* with the headset's microphone in use, music in the headset drops to telephone quality. With the phone's own microphone it would stay good.
- *Setup:* the headset of C4, with music playing in it from another app.
- *Steps:* 1. Listen to the music for half a minute. 2. Start listening. 3. Write down: quieter, stopped, or like a telephone? 4. Say ten words, once with the phone in the hand and once in the pocket. 5. Stop, write down whether the music is good again, and share.
- *Also measured:* the kind of microphone and the levels of the ten words.
- *No pass or fail:* it answers a question for the owner. If the music suffers, the app should choose the phone's microphone by itself (`setInputDevice` in the library), and C4 is run again.

**C6. A call that nobody answers.** Status: **not run, needs a SIM card**

- *Hypothesis:* the ringing takes the sound at most for as long as it lasts, and nobody has to touch the app afterwards.
- *Setup:* a SIM card in the test phone and a second phone. An internet call is another test and does not replace it.
- *Steps:* 1. Start listening and lock the phone. 2. After two minutes call it and let it ring out. 3. Leave it locked for five minutes. 4. Unlock and look at the bar. 5. Stop and share.
- *Pass:* audio is back within 10 s after the ringing ends, still locked. The gap while it rings is written down and is no failure.

**C7. A call that is answered.** Status: **not run, needs a SIM card**

- *Hypothesis:* Android gives the microphone to the call and mutes the app; the app shows it and gets it back by itself.
- *Setup:* as C6.
- *Steps:* 1. Start listening and lock the phone. 2. Call it, answer, and talk for a minute. 3. During the call open the app and read the bar. 4. Hang up and lock it again for five minutes. 5. Unlock, stop and share.
- *Pass:* during the call the bar is **not** red with "Sound is arriving"; audio is back within 10 s after hanging up; the match clock is right.

**C8. The app is killed, and the phone restarts.** Status: **passed** on the Galaxy A23 on 2026-12-05 ([results](#results-of-part-1))

- *Hypothesis:* the match is complete, listening stays off until somebody starts it, and the numbers up to 30 seconds before the end are still there.
- *Setup:* a running match with a goal.
- *Steps:* 1. Start listening, record a goal, and swipe the app away at once. 2. Open it: the goal is there, the clock has gone on, no bar. 3. Start listening again and restart the phone. 4. Open the app again, the same. 5. Hold "Voice" for three seconds, let go, and share: the end of the text has the saved numbers.
- *Pass:* all of that. *Fail:* a lost or doubled goal, or a microphone that is on without a tap.

**C9. Another app wants the microphone.** Status: **not run on a phone**

- *Hypothesis:* a voice message in a chat app mutes us while it is recorded, and audio comes back after it. On Samsung phones the library has an open report of the opposite ([issue 1416](https://github.com/software-mansion/react-native-audio-api/issues/1416)).
- *Setup:* a chat app with voice messages.
- *Steps:* 1. Start listening. 2. Record a voice message of 30 seconds in the chat app. 3. Come back and read the bar. 4. Ask the phone's assistant something, and come back. 5. Wait two minutes, stop and share.
- *Pass:* audio is back within 10 s each time. *Fail:* "NO SOUND is arriving" that stays.

**C10. The same on an iPhone.** Status: **not run, no iPhone.** C1 first; if it fails, the rest waits. The POC's plan has the three ways to get a build onto one.

Order: C1, C2, C8 (one evening at home), then C4 and C5, then C3. C6 and C7 when there is a SIM card.

### Results of part 1

| Date | Experiment | Phone and system | Build (commit) | Audio | Longest quiet | Match right | Pass / fail | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-05 | C1 | Samsung Galaxy A23 (SM-A235F), Android 14, One UI 6.1 | APK of `24c6251` from GitHub, see [below](#the-runs-of-5-december) | 100.0% of 2837.1 s; in the background 100% of 2713.2 s | 0.1 s | Yes: one goal, the clock right to the second | **Pass** | Locked 45 min 13 s, not 15: the owner came back later. No zeros, no gap over 0.5 s |
| 2026-12-05 | C2 | The same | The same | 100.0% of 1718.5 s, all but 37 s of it locked | 0.1 s | Not part of it | **Pass** | Battery saver on in all 7 readings, locked 28 min 2 s, deep Doze. The timer: "Interruption began", 17 s later "Interruption ended", no callback missing |
| 2026-12-05 | C8 | The same | The same | 99.2% of 48.1 s before the kill; 99.0% of 37.4 s before the restart | 0.1 s | Yes: both goals once, the clock right after the kill and after the restart | **Pass** | Microphone off after both, until tapped. The swipe let the app stop cleanly; the restart left a session cut short, whose saved numbers ended as the phone shut down |

The emulator run that came with this document is in the [README](../README.md#what-was-seen). It does not belong in this table.

#### The runs of 5 December

**Build.** The release APK that GitHub built for `main` at `24c6251` (workflow "Referee app", run 47487117263, artifact `referee-android-debug-key-7`). `apps/referee` is the same on `main` at `6a779ee`.
sha256 `be05b3f23b94b184b2f08311cd9295e6896e8027d85f51b15b62259ce009ebe8`, 26,151,478 bytes, versionName 0.0.1. `scripts/check-apk.sh` passed all its checks on that file, and the copy installed on the phone had the same sha256.
It was a first installation of this app on the phone. The POC's app stayed installed and was not touched.

**How.** One evening at home, all three in a row with the same installed build and the same match (Friday Friends, match 1), in Arabic until the measurements were opened.
The phone lay on a table about 2 m from a PC that read an English text aloud through its speakers. Unplugged, ringer muted, Samsung's battery setting for the app as it comes ("battery optimised").
The owner did every tap: permissions, Start, Stop, goals, swipe, restart. adb over Wi-Fi only read: the app's own lines in the system log, and Android's state of this app, the microphone and power.
The reports below were read from the system log (C1, C2) and from the measurements page (C8). "Share as text" was not used. Times are the phone's clock.

**What adb changes.** Wireless debugging was on all evening. While the phone was locked it was asked at the start, after about 10 minutes and at the end, as planned. But in C1 the end came later than planned,
and a script asked every 2 to 3 seconds from minute 14 of the lock until the unlock, about 31 minutes; in C2 the same for the last 8 minutes. That can keep a phone more awake than a pocket would.
C2 reached deep Doze all the same. In C1 Android was in light Doze, not deep Doze, when it was looked at after 14 minutes, before the frequent asking began.

**C1.** Start listening at 18:15:06, a goal, the side button at 18:16:27, unlocked at 19:01:40, Stop at 19:02:23.

- 28367 callbacks, 600 in every full minute; the two clocks the same, so the processor never slept with the microphone on. JS timers did not run in the background, as expected on Android.
- Real sound arrived: the loudest moment of a minute was mostly between -13 and -27 dBFS while the PC was talking.
- Built-in microphone the whole time, no interruption, no change of route.
- The goal is in the timeline once, at 01:26. Somebody tapped it in the 81 seconds before locking; when exactly was not written down, so "the right time" means that it fits those seconds.
  The clock showed 10:00 +39:00 at 19:03:49, which is to the second what 00:34 at 18:15:22 gives.
- After Stop: in the same second the app released the microphone and the system log has the microphone service ended and its notification taken off. Less than a minute later Android counted no use of the microphone by the app.
- Battery 100% at the start, 99% at the end, in whole percents.

**C2.** Battery saver on, a 5-minute timer, Start listening at 19:14:42, locked at 19:14:51, unlocked at 19:42:53, Stop at 19:43:20.

- 17181 callbacks, about 600 in every full minute, also in the minute of the timer.
- The timer rang at 19:19:25: "Interruption began" (Android's audio focus -2). At 19:19:42 "Interruption ended (should resume: true)" (focus back). Its sound is in the numbers: peaks of +1.7 and +1.2 dBFS in those minutes.
- While the owner stopped the timer on the lock screen the app counted as being in front for about 0.4 s, in two pieces at 19:19:42. The POC showed the same after its interruptions. Not a failure.
- Android was in deep Doze (`IDLE`) after 10 and after 20 minutes, with the microphone still running.
- After Stop: microphone and service ended in the same second. Battery 97% at the start and the end.

**C8.** On top of the match of C1 with its goal; battery saver switched off again.

1. Start listening at 19:44:56, a second goal (10:00 +80:26 in the timeline), and the app swiped away from the recent apps. It was on the screen with the goal and the red bar at 19:45:43.
   At 19:45:44 the swipe closed the screen; the app stopped listening by itself ("Microphone released (match closed)"), the microphone service ended and the notification went.
   The process was still alive, so it was force-stopped from the computer about a second later, at 19:45:45.5. That is more than the plan asks; it makes sure the app really starts again.
2. Opened at 19:48:11, a new process, straight on the match: 2-0, the two goals once each, "3 changes saved on this phone", the clock 10:00 +83:33, which is right to the second. No bar, no service, no use of the microphone.
3. Start listening at 19:50:50 and the phone restarted with its power menu. The app's last saved numbers are from 19:51:27, when the phone sent it to the background on the way down.
4. After the restart the owner switched Wireless debugging on again and opened the app at 19:54:16. The same: 2-0, both goals once, three changes, and at 20:12:07 the clock showed 10:00 +107:18, right within a second. No bar, no service, no microphone.
5. Three seconds on "Voice": the page said that the app was closed while listening last time, and at its end were the saved numbers of that session: 37.4 s, audio 99.0%, longest quiet 0.1 s, no zeros, "STILL RUNNING".

- The swipe of step 1 gave the app time to end listening properly, so that session's report was complete and not "cut short". The case of the plan's hypothesis, numbers kept for an app that had no time, was shown by the restart.
- Nothing half-written: the app opened normally each time, with exactly the events that were tapped.

**Not noted, all three:** what the bar said after unlocking (the owner did not report it), and whether the phone's own microphone sign in the status bar went out after Stop; only the system's side was read.
Battery use says little: whole percents, short runs, and adb on Wi-Fi. A pocket, a real match, Bluetooth, calls and other phones were not part of it.

## Part 2: recognition

### What is counted

Each sentence is said once per try and gives one row in a table: what was said, what it should have become, what the recogniser wrote, which command came out, and how long it took.
`npm run score:voice -- results.tsv --by dialect,noise` computes the rest and prints every wrong one. It reads text only, so results of different recognisers, phones and evenings stay comparable.

| | Meaning | Why |
| --- | --- | --- |
| **Wrong action rate** | Another action, another player, or a command although none was given | **The dangerous one.** A wrong goal costs more than ten repeated sentences. It is counted before the referee confirms, because a tired referee confirms what he sees |
| of them, false alarms | A command out of a shout | Decides whether continuous listening is possible at all |
| Command accuracy ("right") | Exactly the action and the players that were meant; for an ambiguous sentence, the question | What the referee experiences |
| Asked | The right action, and the app has to ask who | Safe, costs taps |
| Missed commands | Something was said and nothing came | A nuisance, and he notices |
| Time to the result | From the end of speech to the command on the screen: the middle value, and what nine of ten stay under | Above three seconds the button is faster |
| Word error rate | Words put in, left out or changed, per word said. Vowel signs and the spellings of alef, ya and ta marbuta don't count | Explains the others. **Not a goal of its own:** "هدف ليس" for "هدف ليث" is one small error and a lost goal |

Columns to compare by: `speaker` (a number, never a name), `dialect`, `noise` (quiet, players, players and wind), `distance` (hand, chest, pocket), `phone`, `recogniser`.

**How many tries.** With no wrong action in *n* tries, the true rate can still be about 3/*n*. 67 sentences by one person without an error prove "below 4.5%" and no more. For "below 1%" it takes 300 tries: five people with the whole list.

### The limits, before anything is tried

Proposals for the first version: hold to talk, always confirm.

| | Good enough | Not good enough |
| --- | --- | --- |
| Wrong actions | 2% or less, and none between goal and own goal | over 5% |
| Right, or asked | 90% or more together, 80% right | under 75% together |
| Missed | 8% or less | over 20% |
| Time, nine of ten | 3 s | over 5 s |
| Worst dialect or noise on its own | No more than twice the overall rate of wrong actions | |

For continuous listening, on top of that: at most one false alarm in 10 minutes of real play. Saving without a tap is not on offer, whatever the numbers say.

### The sentences

[voice-sentences.tsv](voice-sentences.tsv): 67 sentences and 12 invented players, two of them on a waiting team. Some share a first or a family name, on purpose. Open it in any spreadsheet.

- The actions are the web app's (`VOICE_ACTIONS` in `supabase/functions/_shared/voiceCommand.ts`), and so are most words. A test checks that the list uses nothing else.
- Mostly Levantine, as the web app expects (`ar-JO` in `src/lib/speech.ts`), with standard Arabic, Egyptian ("جون") and Gulf ("قول") variants. "جون" and "قول" are **not** among the web app's words.
- Nine are shouts that must give nothing, four are ambiguous and must give a question, three are corrections ("قصدي").
- **They were written at a desk.** Somebody who referees has to read them once and replace what nobody would say. Nicknames and names in Latin letters need more lines.

**Done, on a computer, without a recogniser:** the web app's rules for the phone (`understandLocally`) were given all 67 as perfect text. None became a wrong command, 22 of the 58 commands and questions were settled, and the other 36 stayed open.
On the web those go to Claude, which was not asked here. So with perfect hearing the rules are safe, and they are not enough alone. The test repeats this on every change.

### How to collect without recording anybody

1. **Text only, first choice.** Somebody reads the list aloud, the recogniser writes, and only the text is kept. No sound is stored, so nobody's voice has to be protected. The price: every recogniser hears another reading.
2. **Recordings, only if two candidates are too close to tell apart.** Adult volunteers, not players during a match. They agree in writing to: which 67 sentences, who hears them, that they go to the candidates' servers if one is a cloud service, the day they are deleted, and that they can change their mind.
   Recorded with the phone's own recorder and not with this app, which stays unable to store sound. Never in this repository, which is public, and never in an issue or pull request.
3. **Never:** recording a match to find sentences in it. The players did not agree, and some are children.

### The experiments

**R0. Which recogniser, and is there offline Arabic?** Planned in pull request #98, which adds it to this list. Status: **run** on the Galaxy A23 on 2026-12-05, apart from part 1, with nothing installed or downloaded. **No offline Arabic through Google voice typing**

- *What the owner saw:*
  - Samsung Keyboard, Voice input: "Samsung voice input" is the one chosen.
  - Settings, General management, Keyboard list and default: "Google voice typing" is in the list. It comes with the Google app; it is not Gboard.
    (The first version of this entry said that it was not in the list. The owner looked again: it is.)
  - Google voice typing, Offline speech recognition: installed, "English (UK)" only. **No Arabic is installed, and none is offered for download** in the list of all languages.
- *What adb showed* (package names and Android's speech recognition services only):
  - The keyboard is Samsung's (`com.samsung.android.honeyboard` 5.8.30.7). Google's keyboard, Gboard, is not installed.
  - Android's default recognition service, the one an app gets from `createSpeechRecognizer`, is `GoogleRecognitionService` of the Google app (`com.google.android.googlequicksearchbox` 17.80.14).
  - Recognition services are also offered by Android System Intelligence (`com.google.android.as`) and Speech Services by Google (`com.google.android.tts`, build of 2026-10-26).
  - Samsung's voice service (`com.samsung.android.intellivoiceservice`) is installed.
- *What follows for #98:* its option A, Android's recogniser offline, is **not available on this phone through Google voice typing**, and R1 cannot run offline as written. By #98's own rule ("no offline Arabic: A is out on this phone"),
  the owner now chooses between B, the same recogniser online with every sentence going to Google, and the other options there, before anything else is built. **That is the owner's decision. Nothing of it was done.**
- **Not answered:** the languages of Samsung's voice input and whether it works offline, and what the on-device recogniser reports to an app (`checkRecognitionSupport`, `getSupportedLocales` in `expo-speech-recognition`).
  The keyboard's settings page is strong evidence for Google's side, not proof of what an app would get. A small test build of this app could ask Android; not done.

**R1. What does the phone understand offline?** Status: **not run.** Needs no app and no account

- *Hypothesis:* the phone's own Arabic voice typing gets the action words right and loses names.
- *Setup:* the test phone with Google's keyboard, Arabic downloaded for offline voice typing if the phone offers it. If it does not, that is the result.
- *Steps:* 1. Turn on aeroplane mode. 2. Open a notes app and tap the keyboard's microphone. 3. Read a sentence, wait for the text, press Enter, read the next; the phone in your hand, in a quiet room. 4. Copy the 67 lines into the column `heard` of the list. 5. Send the file.
- *Measured:* the score tool gives the word error rate; the rules of the web app can then be run over the text for the commands.
- *Go on with it if:* the word error rate is 25% or less and at least 70% of the names are right. *Drop it if:* over 50%, or no Arabic offline.

**R2. The same at the pitch.** Status: **not run**

- *Hypothesis:* noise costs more than dialect, and the distance to the mouth more than both.
- *Setup:* R1's winner, beside a running game. Nobody else's voice is meant to be picked up, and no sound is kept.
- *Steps:* 1. Aeroplane mode on. 2. Read the list with the phone held close to the mouth. 3. Read it again with the phone at the chest. 4. Note wind and noise for each. 5. Send both files.
- *Pass:* the limits above, in the column `noise` too.

**R3. Other people.** Status: **not run.** Five speakers, at least two dialects, the whole list each, as in R2 with the phone close. Pass: the limits above, also for the worst speaker. *Steps:* the same five, one file per speaker, with a number and no name.

**R4. A model inside the app.** Status: **not run, needs a build that does not exist.** Hypothesis: a Whisper model of 140 to 470 MB answers within 3 s on the Galaxy A23. Pass: that, with 5 s of speech, and the capture limits of part 1 hold while it computes. First question: speed. Only if it passes: R1 to R3 again.

**R5. Continuous listening.** Status: **not run, and not before R1 to R3 pass and the players' side is settled** ([one-mobile-app.md](one-mobile-app.md#continuous-listening-or-hold-to-talk)). Hypothesis: with real play around it the false alarms are too many. Pass: at most one in 10 minutes, over three games.

### Candidates, from their own documentation

Read on 2026-12-05. **None was called, installed or integrated**, and no accuracy below was measured by us. "Into our engine" means: our capture gives 16 kHz mono float samples in pieces of 100 ms; can they be handed over?

| Candidate | Arabic | Offline | Our audio | Long sessions | Cost | Privacy and licence |
| --- | --- | --- | --- | --- | --- | --- |
| **Android's own recogniser, on the phone** (`createOnDeviceSpeechRecognizer`, Android 12) | Depends on the phone and the installed language packs. Can be asked from Android 13 on (`checkRecognitionSupport`) | Yes | From Android 13 through a pipe (`EXTRA_AUDIO_SOURCE`). A recogniser may ignore it and open the microphone itself | "[Not intended](https://developer.android.com/reference/android/speech/SpeechRecognizer) to be used for continuous recognition". From Android 13 sessions in segments, if the recogniser supports them | None | Stays on the phone. The ordinary one (`createSpeechRecognizer`) is "likely to stream audio to remote servers", **also without our app having `INTERNET`**, because another app does it |
| **iPhone, older** (`SFSpeechRecognizer`) | To be asked on an iPhone (`supportedLocales`, `supportsOnDeviceRecognition`) | Only where the second one says yes | Yes, as buffers | "[One-minute limit](https://developer.apple.com/documentation/speech/sfspeechrecognizer)", and limits per device and app per day | None | Apple's servers if not offline |
| **iPhone, iOS 26** (`SpeechAnalyzer`, [`SpeechTranscriber`](https://developer.apple.com/documentation/speech/speechtranscriber)) | Apple publishes no list; asked at run time. Developers [report](https://developer.apple.com/forums/thread/797835) that Arabic was listed and could not be downloaded | Yes, after a download. Not on every iPhone | Yes, as buffers | Made for long audio | None | On the phone |
| **[expo-speech-recognition](https://github.com/jamsch/expo-speech-recognition)**, a wrapper of the two systems' recognisers | As above | As above | **No:** it opens the microphone itself, or takes a file | Continuous from Android 13 | None | MIT. Good for R1 inside an app, and not beside our engine |
| **Whisper** ([whisper.cpp](https://github.com/ggml-org/whisper.cpp) through [whisper.rn](https://github.com/mybigday/whisper.rn)) | [One model for many languages](https://github.com/openai/whisper), Arabic among them. How good the small ones are with dialects is not stated | Yes | **Yes, as it is:** `transcribeData` takes 16 kHz mono float | Works on pieces, not on a stream; a detector for speech is included | None. The download is 142 MB (base) or 466 MB (small), and it needs about 390 or 850 MB of memory | MIT. Sound stays on the phone. The A23 is a small phone for it |
| **[Vosk](https://alphacephei.com/vosk/models)** | Models of 318 MB (16.4% word errors on television news) and 1.3 GB, and Tunisian ones. No Levantine | Yes | As samples, through a native module of our own | A stream by design | None | 318 MB model: Apache 2.0. The 1.3 GB one is **AGPL**: not for this app without legal advice |
| **[NVIDIA FastConformer Arabic](https://huggingface.co/nvidia/stt_ar_fastconformer_hybrid_large_pcd_v1.0)** | 13% word errors on read sentences; its card warns about dialects | Possible in principle; nobody here has put it on a phone | A native module of our own | Not a streaming model | None | CC-BY 4.0: name the source |
| **[Google Cloud Speech-to-Text](https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages)** | Jordan, Palestine, Lebanon and others with three models, Syria with one (`chirp_3`). Takes a list of expected words: the players' names | No | Yes, as a stream through a server of ours, never with a key in the app | Yes, in pieces | [$0.016 a minute](https://cloud.google.com/speech-to-text/pricing) | Sound goes to Google, EU region possible. [Not kept](https://docs.cloud.google.com/speech-to-text/docs/data-usage-faq) unless one opts in |
| **[Azure Speech](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt)** | Jordan, Palestine, Syria, Lebanon and others. The table names phrase lists only for `ar-SA` | No | The same | Yes | [$1 an hour](https://prices.azure.com/api/retail/prices?$filter=meterName%20eq%20%27S1%20Speech%20To%20Text%27%20and%20armRegionName%20eq%20%27westeurope%27) as a stream (West Europe); 5 hours a month free | Sound goes to Microsoft; as a stream "[no data is stored at rest](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security)" |

What 40 commands of 5 seconds cost an evening in the cloud: about 5 cents. Two hours of continuous listening: about 2 dollars, and two hours of everybody's voices at somebody else's computer.

**Recommended order:** the phone's own recogniser first (R1 costs an hour and no code). Then Whisper inside the app, because it fits our engine and keeps the promise that no sound leaves the phone.
A cloud service last, as the yardstick for the best that is possible, or when both fail: it needs an account, money, a server of ours and another promise to the players. That is the owner's decision.
