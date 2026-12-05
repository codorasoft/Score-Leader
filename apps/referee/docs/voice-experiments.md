# Voice: the next experiments

Two questions that must not be mixed up:

| | Question | Where it stands on 2026-12-05 |
| --- | --- | --- |
| **Part 1, capture** | Does the sound reach the app, for a whole match, whatever the phone does? | Yes on one Android phone with the POC build, for what was tried. Not repeated with this app. Nothing on an iPhone |
| **Part 2, recognition** | Is what the referee said understood? | **Not one sentence has been tried.** The app has no recogniser |

**The POC's results say nothing about recognition.** 100% of the audio means that the numbers arrived. Whether a person, or a program, could make out a name in them
with five-a-side going on around is not known.

**With hold to talk the capture engine may not be used at all:** a phone recogniser opens the microphone itself. Capture is then measured per press (did the microphone open, did a level arrive), and kept apart from recognition as in [arabic-voice.md](arabic-voice.md#capture-and-recognition-kept-apart).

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

**C1. Screen off, 15 minutes.** Status: **not run** (passed on the POC build)

- *Hypothesis:* the capture code behaves in this app as it did in the POC.
- *Setup:* charger out, battery saver off, Samsung's battery setting for the app left as it is.
- *Steps:* 1. Start listening. 2. Record one goal. 3. Press the side button and put the phone down for 15 minutes. 4. Unlock, look at the bar, wait ten seconds. 5. Stop and share.
- *Pass:* the limits above.

**C2. Battery saver, 20 minutes.** Status: **not run** (passed on the POC build)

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

**C8. The app is killed, and the phone restarts.** Status: **not run on a phone**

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
| | | | | | | | | None yet |

The emulator run that came with this document is in the [README](../README.md#what-was-seen). It does not belong in this table.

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

The tool also counts **the names written as the list spells them** (after the same normalising, with ل، لل، ع، و joined in front or «ال» left out allowed), and with `--rules` it makes the commands itself: the web app's rules on the phone read the column `heard`, so a recogniser test needs no column `got`. What the rules leave open counts as missed; on the phone it becomes a question.
A row whose sound never arrived (the capture failed) is not a recognition result: mark it in a column `capture` (`ok`, or what failed), and read the recognition numbers in the group `capture = ok` of `--by capture`.

**How many tries.** With no wrong action in *n* tries, the true rate can still be about 3/*n*. 74 sentences by one person without an error prove "below 4%" and no more. For "below 1%" it takes 300 tries: five people with the whole list (370).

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

[voice-sentences.tsv](voice-sentences.tsv): 74 sentences and 14 invented players, two of them on a waiting team. Some share a first or a family name, on purpose. Open it in any spreadsheet.

- The actions are the web app's (`VOICE_ACTIONS` in `supabase/functions/_shared/voiceCommand.ts`), and so are most words. A test checks that the list uses nothing else.
- Mostly Levantine, as the web app expects (`ar-JO` in `src/lib/speech.ts`), with standard Arabic, Egyptian ("جون") and Gulf ("قول") variants. "جون" and "قول" are **not** among the web app's words.
- Nine are shouts that must give nothing, four are ambiguous and must give a question, three are corrections ("قصدي").
- Seven are about names: hamza and ta marbuta («لأسامة»), a player kept in Latin letters and said in Arabic («أحمد»، «صالح» for "Ahmad Saleh"), a nickname («حمودة» with two محمد), and English inside Arabic.
- **They were written at a desk.** Somebody who referees has to read them once and replace what nobody would say. Real nicknames need more lines.

**Done, on a computer, without a recogniser:** the web app's rules for the phone (`understandLocally`) were given all 74 as perfect text. None became a wrong command, 25 of the 65 commands and questions were settled, and the other 40 stayed open (all four name lines in another script or a nickname among them).
On the web those go to Claude, which was not asked here. So with perfect hearing the rules are safe, and they are not enough alone. The test repeats this on every change.

### How to collect without recording anybody

1. **Text only, first choice.** Somebody reads the list aloud, the recogniser writes, and only the text is kept. No sound is stored, so nobody's voice has to be protected. The price: every recogniser hears another reading.
2. **Recordings, only if two candidates are too close to tell apart.** Adult volunteers, not players during a match. They agree in writing to: which 74 sentences, who hears them, that they go to the candidates' servers if one is a cloud service, the day they are deleted, and that they can change their mind.
   Recorded with the phone's own recorder and not with this app, which stays unable to store sound. Never in this repository, which is public, and never in an issue or pull request.
3. **Never:** recording a match to find sentences in it. The players did not agree, and some are children.

### The experiments

**R0. Which recogniser, and is there offline Arabic?** Status: **not run.** Five minutes, nothing installed

- *Steps:* on the test phone, write down the default voice input (Samsung's or Google's), and in Google's voice typing settings under offline speech every Arabic variant offered, with its exact name.
- *Result:* none offline means R1 has nothing to test on this phone, and the owner chooses the next candidate ([arabic-voice.md](arabic-voice.md#decisions-for-the-owner)) before anything is built.

**R1. What does the phone understand offline?** Status: **not run.** Needs no app and no account

- *Hypothesis:* the phone's own Arabic voice typing gets the action words right and loses names.
- *Setup:* the test phone with Google's keyboard, Arabic downloaded for offline voice typing if the phone offers it. If it does not, that is the result.
- *Steps:* 1. Turn on aeroplane mode. 2. Open a notes app and tap the keyboard's microphone. 3. Read a sentence, wait for the text, press Enter, read the next; the phone in your hand, in a quiet room. 4. Copy the 74 lines into the column `heard` of the list. 5. Send the file. **Aeroplane mode stays on:** online, every sentence would go to Google, which needs the reader's and the owner's yes first.
- *Measured:* `npm run score:voice -- r1.tsv --rules --by kind`: word errors, names written as in the list, and the commands the rules make of the text.
- *Go on with it if:* no wrong action after the rules, names 70% or more, word errors 25% or less. *Drop it if:* any goal read as an own goal or the other way, two or more wrong actions, names under 50%, word errors over 50%, or no Arabic offline.

**R2. The same at the pitch.** Status: **not run**

- *Hypothesis:* noise costs more than dialect, and the distance to the mouth more than both.
- *Setup:* R1's winner, beside a running game. Nobody else's voice is meant to be picked up, and no sound is kept.
- *Steps:* 1. Aeroplane mode on. 2. Read the list with the phone held close to the mouth. 3. Read it again with the phone at the chest. 4. Note wind and noise for each. 5. Send both files.
- *Pass:* the limits above, in the column `noise` too.

**R3. Other people.** Status: **not run.** Five speakers, at least two dialects and at least two from Palestine, the whole list each, as in R2 with the phone close. Pass: the limits above, also for the worst speaker. *Steps:* the same five, one file per speaker, with a number and no name.

**R4. A model inside the app.** Status: **not run, needs a build that does not exist.** Hypothesis: a Whisper model of 140 to 470 MB answers within 3 s on the Galaxy A23. Pass: that, with 5 s of speech, and the capture limits of part 1 hold while it computes. First question: speed. Only if it passes: R1 to R3 again.

**R5. Continuous listening.** Status: **not run, and not before R1 to R3 pass and the players' side is settled** ([one-mobile-app.md](one-mobile-app.md#continuous-listening-or-hold-to-talk)). Hypothesis: with real play around it the false alarms are too many. Pass: at most one in 10 minutes, over three games.

**R6. The same list through cloud services.** Status: **not run, and only if R0 or R1 rule out the phone's own recogniser, and the owner approves.** Recorded voices with written consent, sent by a script outside the app; under $1 per round. Design and costs in [arabic-voice.md](arabic-voice.md#the-deciding-experiment).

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

**Recommended order, changed on the same day by [arabic-voice.md](arabic-voice.md):** the phone's own recogniser on the phone first (R0 and R1 cost an hour and no code). If it fails: the same recogniser online, or a cloud service behind a server of ours, both the owner's decision.
Whisper inside the app moves to last: the published numbers for Palestinian and Jordanian speech are about 40 to 50% word errors **for the largest model** ([Casablanca](https://arxiv.org/html/2410.04527v1)), and the models that fit a phone are smaller and slower.
Also learned there: `SpeechTranscriber` on iOS 26 has **no** Arabic (an Apple reply in the forum thread above, January 2026); `expo-speech-recognition` 58.1.2 is numbered for this SDK; AWS has no Levantine locale; Google `chirp_3` takes name hints for `ar-PS` and `ar-JO`.
