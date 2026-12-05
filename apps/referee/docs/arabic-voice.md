# Arabic voice: from a spoken sentence to a confirmed command

Written on 2026-12-05. Research and design only: nothing was built into the app, no recogniser was called, no sound was sent anywhere, nothing was paid for.
**Updated the same day with R0** ([voice-experiments.md](voice-experiments.md#the-experiments-1)): the owner's look at the settings of the Galaxy A23 and a probe app ([tools/r0-probe](../tools/r0-probe/README.md)) that asked Android for every recogniser's languages, without a microphone or internet permission. **The test phone has no Arabic in any recogniser an app can use.** The decision below is changed accordingly.
Every fact from outside this repository was read on 2026-12-05 from the page linked beside it, unless another date is given. What could not be verified is in [its own section](#what-is-not-known).
The experiments are in [voice-experiments.md](voice-experiments.md), the app's design in [architecture.md](architecture.md) and [one-mobile-app.md](one-mobile-app.md).

## The decision

1. **The recogniser on the phone (option A) is out on the test phone.** R0 found no Arabic, installed or offered for download, in either recogniser an app can reach on the Galaxy A23 (Speech Services by Google, the default; Android System Intelligence, the on-device one). Samsung's recogniser can't be used by other apps at all. By this document's own rule below, the first version moves to the fallback.
2. **What stays, whichever recogniser:** hold to talk; the players' names as hints; **the web app's rules on the phone** to turn the text into a command; **nothing is ever guessed**: what the rules can't settle becomes a question (the action, and a few players to choose from) in the usual button flow, and every command is shown in Arabic and tapped before `MatchRecorder.record()`.
   The app's voice code should take the recogniser as a choice behind one small interface, so A can come back for phones that have Arabic offline (run the probe on them) without a rewrite.
3. **The fallback, each step an owner's decision, in this order:** (a) **B**, the same Android recogniser online (`requiresOnDeviceRecognition` off), which sends the referee's sentence to Google as the web app's browser recogniser does today. Free, and the smallest change. Whether Speech Services by Google takes Arabic online **from an app** is not known: it reports no online languages at all, for any language.
   (b) a paid cloud recogniser (Google Chirp 3 `ar-PS`/`ar-JO`, Azure, or OpenAI) behind a server function of ours, fed with our own capture. Each step means `INTERNET` in the release build and a sentence leaving the phone, so the store forms and the privacy text change.
4. **Whisper on the phone is not the next step.** The published numbers for Palestinian and Jordanian speech are poor even for the largest model, the small ones are worse, and the test phone is a mid-range one. It stays R4, now the only fully offline option left on this phone.
5. **What decides it next:** R1 **online** with the owner's own voice only (B), after the owner's yes ([the tool is ready](../tools/r1-online/README.md); what the yes covers is in its table), then R2 at the pitch and R3 with five people. Switch when the limits below fail; [the experiment](#the-deciding-experiment) has the numbers.

**Switch from A to the fallback when:** the phone offers no offline Arabic (R0: **this is what happened on the Galaxy A23**), or R1/R2 write fewer than 70% of the names as the list spells them, or let a wrong action through the rules, or nine of ten results take more than 3 seconds.
**Switch back or stop voice when:** no candidate reaches the limits of [voice-experiments.md](voice-experiments.md#the-limits-before-anything-is-tried) with five speakers. Buttons stay the main way in either way.

## What exists today

**The web app's voice works in production** (`src/lib/speech.ts`, `src/components/VoiceSheet.tsx`, `supabase/functions/voice-command`, `supabase/functions/_shared/voice*.ts`):

| Step | What it does | What it costs |
| --- | --- | --- |
| Hearing | The browser's own recogniser (Web Speech API) with `ar-JO`, three guesses per round. Chrome on Android sends the sound to Google; it "needs a connection" (`speech.ts`) | Nothing for us; the sound goes to Google under the browser's terms |
| Rules on the phone | `understandLocally`: pause, resume, undo, and goals (with an assister), interceptions and yellow cards whose players are named outright. Only when **every** guess of the recogniser says the same | Nothing, no wait |
| Claude | Everything else: `voice-command` sends the sentence, the other guesses, the roster with team colours and name hints to `claude-haiku-5-5` (low effort, a JSON schema that only allows roster keys) | Estimated **$0.0004 to $0.0006 per call**: about 3,000 to 4,000 tokens in (the long instructions and the roster), about 100 out, at $0.10 / $0.50 per million. The function logs the real counts per call, without words |
| Confirm | The action is shown; Confirm, Edit, Close. **An opt-in setting saves a clear one without Confirm** (`voicePrefs.ts`) | |

What the history of those files says was learned (`git log -- src/lib/speech.ts supabase/functions/voice-command …`, 15 to 18 November 2026): the recogniser stops at every pause, so a held button restarts it and joins the rounds; listening must never wait for ever on a recogniser that says nothing (start, silence, stop and total limits); a cut-off sentence is never saved on its own; **the scorer and the assister were mixed up more than once** (`633fa78`, `b6d1be9`, `9859766`, `a23527e`); misheard names only ever *suggest* players (`5b89a02`).

**The referee app** has the microphone (`src/voice`: capture engine, session, measurements), no recogniser, no interpreter, and **no `INTERNET` permission in its release build** (`plugins/releaseWithoutInternet.js`, checked by `scripts/check-apk.sh`). Its rules for the match know no `interception` yet (planned in [architecture.md](architecture.md)).

## The recognisers

"Our audio" means: can it take the 16 kHz mono pieces our capture engine already delivers, or does it open the microphone itself?

**Android's own recogniser.**
- `SpeechRecognizer.createOnDeviceSpeechRecognizer` (Android 12) keeps the sound on the phone. The ordinary `createSpeechRecognizer` "is likely to stream audio to remote servers" and "is not intended to be used for continuous recognition" ([reference](https://developer.android.com/reference/android/speech/SpeechRecognizer)). The audio is sent by the recogniser's app, so **our app's missing `INTERNET` does not stop it**: only asking for on-device recognition keeps the promise that no sound leaves the phone.
- From Android 13: `checkRecognitionSupport` says which languages are installed or can be downloaded, `triggerModelDownload` asks for one, `ERROR_LANGUAGE_UNAVAILABLE` says "supported, but not downloaded yet".
- **Names:** `EXTRA_BIASING_STRINGS` (a list the recogniser "should bias" towards) exists ([reference](https://developer.android.com/reference/android/speech/RecognizerIntent)). Whether Google's offline Arabic honours it is not documented.
- **Our audio:** `EXTRA_AUDIO_SOURCE` takes an open audio stream, but "if … the recognizer does not support this feature, the recognizer will open the mic". In practice the recogniser takes the microphone.
- **Which Arabic, offline:** no official list was found for the platform recogniser. Google's newer [ML Kit speech recognition](https://developers.google.com/ml-kit/genai/speech-recognition/android) (alpha, `1.0.0-alpha2`) lists **no Arabic in its basic mode** and only `ar-SA` (beta) in its advanced mode, which needs Pixel 10 class hardware. A Galaxy A23 is not among them.
- The reference marks `createOnDeviceSpeechRecognizer` as deprecated in a coming Android version ("API level 10000"); the page names no replacement. Not urgent for Android 14 phones, worth watching.
- **On the Galaxy A23 (R0):** both Android services (Speech Services by Google, the default; Android System Intelligence, the on-device one) have `en-GB` installed and offer the same 30 locales for download, **none of them Arabic**. Neither reports any online language.
- **Samsung:** `expo-speech-recognition` warns that Bixby "may not return results" for some calls and lets the app choose a service by package. On the A23 that choice does not exist: Samsung's recogniser is not an Android `RecognitionService`, and its own interface serves only Samsung-signed apps on a built-in list (R0). "Samsung voice input" is a feature of Samsung's keyboard, not something an app can call.

**iPhone.** `SpeechTranscriber` (iOS 26) does **not** support Arabic: it listed it by mistake, an Apple account wrote in January 2026 ([forum](https://developer.apple.com/forums/thread/797835)). `DictationTranscriber` and the older `SFSpeechRecognizer` remain; whether either has Arabic **on the device** can only be asked on an iPhone (`supportsOnDeviceRecognition`). There is none.

**[expo-speech-recognition](https://github.com/jamsch/expo-speech-recognition)** wraps both systems: MIT, version **58.1.2 published on 3 December 2026**, numbered for Expo SDK 58 (npm). Options that matter: `requiresOnDeviceRecognition`, `contextualStrings` (the names; "seems to work better on iOS"), `androidRecognitionServicePackage`, `continuous` (Android 13+), `getSupportedLocales`, `androidTriggerOfflineModelDownload`.
It opens the microphone itself or reads a file (`audioSource`, Android 13+); it **can't take our buffers**. It can save the audio (`recordingOptions.persist`): never switched on. The README does not mention the New Architecture; a build in CI answers that.

**Open models on the phone.**

| Model | Arabic evidence | Size | Our audio | Licence |
| --- | --- | --- | --- | --- |
| Whisper ([whisper.cpp](https://github.com/ggml-org/whisper.cpp), through [whisper.rn](https://github.com/mybigday/whisper.rn) 0.7.4) | **Palestinian TV series: 50.2% word errors for large-v3, 48.6% for large-v2; Jordanian 39.7%** (best of four zero-shot models, with text normalised; [Casablanca, 2024](https://arxiv.org/html/2410.04527v1)). Large-v2 on Palestinian YouTube 51.9% ([2023](https://ar5iv.labs.arxiv.org/html/2306.02902)). Tiny on read Arabic (FLEURS): 66% (Moonshine's [paper](https://arxiv.org/html/2509.02523v1) and model card). No dialect numbers for base or small | tiny 75 MB / ~273 MB memory, base 142 / 388, small 466 / 852 | **Yes**: `transcribeData` takes 16 kHz mono float. `initialPrompt` can carry the names | MIT |
| Moonshine tiny-ar | Read Arabic (FLEURS) 20.8% for 27M parameters, against 66% for Whisper tiny ([paper](https://arxiv.org/html/2509.02523v1)). No dialect numbers | Small | A native module of our own | Non-English models: "Moonshine AI Community License", with limits; to be read before use |
| Vosk, NVIDIA FastConformer | As in [voice-experiments.md](voice-experiments.md#candidates-from-their-own-documentation): TV news and read speech, no Levantine model | 318 MB to 1.3 GB | A native module of our own | Apache 2.0, the big Vosk model AGPL, FastConformer CC-BY 4.0 |

Speed: whisper.rn's own figures are about 2 s for a base result on a Snapdragon 888; the A23 has a slower processor, so base will very likely miss 3 s there (an inference, R4 measures it).
**Read with care:** these numbers come from long, conversational TV speech. Our sentences are two to six words from a list of about 30 command words and 15 names. That is easier for the words and much harder for the names, and nobody has published numbers for it.

**Cloud services** (each needs `INTERNET`, an account, a server function of ours holding the key, and consent for the sound to leave the phone):

| Service | Levantine locales | Name hints | Price, per minute of sound | What it keeps |
| --- | --- | --- | --- | --- |
| [Google Speech-to-Text V2](https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages) | `ar-PS`, `ar-JO`, `ar-LB` (`chirp_3`, `long`, `short`), `ar-SY` (`chirp_3`), regions EU and US | "Model adaptation" for `chirp_3` and `short` | [$0.016](https://cloud.google.com/speech-to-text/pricing) | [Not kept](https://docs.cloud.google.com/speech-to-text/docs/data-usage-faq) unless one opts in |
| [Azure Speech](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt) | `ar-PS`, `ar-JO`, `ar-SY`, `ar-LB` | Phrase lists listed for `ar-SA` only (read earlier the same day) | $1 an hour, West Europe ([retail price API](https://prices.azure.com/api/retail/prices?$filter=meterName%20eq%20%27S1%20Speech%20To%20Text%27%20and%20armRegionName%20eq%20%27westeurope%27)); 5 free hours a month; billed per second | Streaming: "no data is stored at rest" |
| [OpenAI](https://developers.openai.com/api/docs/pricing) | No locales; Arabic is one language | A text prompt (not checked today) | `gpt-4o-transcribe` $0.006, `gpt-4o-mini-transcribe` $0.003, `gpt-transcribe` $0.0045 (estimates on the page) | [Transcriptions](https://developers.openai.com/api/docs/guides/your-data): not used for training, no 30-day retention, eligible for zero retention |
| [Deepgram Nova-3](https://developers.deepgram.com/docs/models-languages-overview) | `ar-PS`, `ar-JO`, `ar-LB`, `ar-SY` and more | Keyterms, $0.0013 a minute extra; for Arabic not confirmed | [$0.0043](https://deepgram.com/pricing) recorded, $0.0048 streaming (promotion) | **Kept by default** for model improvement; `mip_opt_out=true` per request gives zero retention ([trust page](https://developers.deepgram.com/trust-security/)) |
| [ElevenLabs Scribe v2](https://elevenlabs.io/pricing/api) | Arabic; no locales seen | Keyterms, $0.05 an hour extra | $0.20 an hour; per second, no minimum | Zero retention for enterprise customers only |
| [AWS Transcribe](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html) | **None:** Gulf (`ar-AE`) and standard (`ar-SA`) only | | ($0.006 recorded, per second) | Out |

**Accuracy on Palestinian speech and on names: no cloud provider publishes a number**, and no study of Arabic personal names in a recogniser was found. Names in Latin letters read out in Arabic (a roster with "Ahmad", a referee saying «أحمد») are a problem of the interpreter, not of the recogniser.

## Comparison

**Volume assumed:** a command is 4 seconds of sound; 40 commands an evening (six matches of 6 to 7); two evenings a week per coach; **10 coaches: about 3,500 commands and 230 minutes of sound a month.** At 200 coaches, multiply by 20.

| | Arabic and dialect (evidence) | Names | Offline | Privacy | Time to text | Cost, 10 coaches a month | Battery | Effort | Risk |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **A. Android recogniser, on the phone** | **None on the Galaxy A23** (R0): no Arabic installed or offered by either service. Other phones unknown | Hints exist; honoured? unknown | Not on the A23 | Sound stays on the phone | Unknown; R1 shows it roughly | $0 | A few seconds of work per command | One library, a screen, the mapping. Days | Arabic offline may not exist on the A23; Samsung's service; future deprecation |
| **B. Same, online** | Google's, as the web app's browser uses today; no numbers. Whether the A23's service takes Arabic online from an app: not reported (R0), untested | As A | No | Sound to Google under Google's terms; no contract of ours | Unknown; the web app's measurements of the browser's recogniser ([voiceMetrics.ts](../../../src/lib/voiceMetrics.ts)) give a hint | $0 | As A | **One switch** in A's code, plus `INTERNET` for nothing else | Breaks the app's promise; store forms and privacy text change |
| C. iPhone recogniser | Unknown; `SpeechTranscriber` has none | Hints exist | Unknown | On the phone if offline | Unknown | $0 | Small | Same library as A | No iPhone to test |
| D. Whisper on the phone | Published: about 50% word errors on Palestinian TV for the **largest** model; small ones worse | Prompt | Yes | On the phone | Very likely over 3 s for base on the A23 (inference) | $0, but a 142 to 466 MB download | Heavy bursts | Native library, model download, memory. Weeks | Slow and weak where it matters |
| E. Google Cloud, `ar-PS` | Locale exists; no numbers | Model adaptation | No | Contract; not kept unless opted in; EU region | Unknown | ~$3.70 (if billed per second: not confirmed for V2) | Small | Server function, upload of our audio, `INTERNET`, sign-in. A week or more | Network at the pitch; consent; Apple 5.1.2 |
| F. OpenAI transcribe | No numbers for Levantine | Prompt | No | Not trained on, not kept, zero retention possible | Unknown | ~$0.70 to $1.40 | Small | As E | As E |
| G. Azure, `ar-PS` | Locale exists; no numbers | Phrase lists not listed for `ar-PS` | No | Streaming not stored | Unknown | $0: 3.8 hours, inside the free 5 a month | Small | As E, with Microsoft's SDK | As E |
| H. Deepgram, ElevenLabs | Locale (Deepgram) / language (ElevenLabs); no numbers | Keyterms | No | Deepgram keeps by default; ElevenLabs' zero retention is for enterprise | Unknown | ~$1.00 to $1.30 | Small | As E | As E, plus retention settings to get right |
| The interpreter: rules on the phone, then Claude when online | Rules: none wrong of 74 with perfect text | Exact whole-word match; hints only suggest | Rules yes, Claude no | Claude gets sentence and names | Rules: none; Claude: about a second meant (code comment), logged as `model_ms` | ~$1 (60% of commands go to Claude, ~$0.0005 each) | | Rules: import and a mapping. Claude: `INTERNET`, sign-in | Scorer/assister mix-ups, as the history shows |

**Money decides nothing here.** Every cloud option costs a few dollars a month at this volume, and under $100 at 200 coaches. What decides is whether the phone understands Palestinian names offline, whether the pitch has signal, and what the players have been promised.

## The interpreter

**What can be reused as it is.** `understandLocally`, `goalParts`, `hasCorrection`, `finalWords`, `voiceNameHints` and `readVoiceAnswer` are plain TypeScript without Deno or browser APIs. This app's tests already load them straight from `supabase/functions/_shared/` and prove on every change that the rules turn none of the 74 sentences into a wrong command.
In the app they need either Metro's `watchFolders` for that folder or a shared package, the same question as `packages/match-core` in [architecture.md](architecture.md#the-web-apps-rules): decide both together.

**What has to be written** (a pure function, completely testable without a phone):

| Voice says | Becomes | From |
| --- | --- | --- |
| `goal`, `own_goal` | `goal` / `own_goal` with `teamId` from the lineup, `assistId` | `MatchSetup.lineup` |
| `yellow_card`, `red_card` | `card` with `yellow`/`red`, `suspensionMinutes` | |
| `swap` | `swap` with the two teams they leave | lineup |
| `pause`, `resume` | `clock_pause`, `clock_start` | |
| `undo` | `undo` of the last undoable command | the match state |
| `interception` | **nothing yet**: a question "not available", until the app has the type | |

The roster for the rules is `VoicePlayer { id, name, team, playing }`, built from `MatchSetup.players`, the lineup and the team colours, the colour said the way the referee says it in Arabic.

**What changes offline.** On the web, 36 of 58 commands with perfect text go to Claude; here, with the seven new name sentences, it is **40 of 74 sentences that the rules leave open** (25 of the 65 commands and questions settled, the 9 shouts rightly ignored). Without a connection they don't go anywhere. So the phone needs a second, equally careful step that **asks instead of answering**:
- the action from the command words the rules already know (`COMMAND_WORDS`, the phrase lists in `voiceLocal.ts`); none found, or two kinds found: "What happened?" with the action buttons;
- the players from `voiceNameHints` (exact name parts, then one-letter-off suggestions), at most four large buttons and "someone else";
- a correction, a negation or "or" in the sentence (`hasCorrection`): the question, always.

When the app is online (step 10 of [one-mobile-app.md](one-mobile-app.md#the-order)), `voice-command` can replace this second step: 5 seconds at most instead of the web's 15, its answer checked by `readVoiceAnswer` and by the match's own `refusal()`, and the question when it is late. It sends the sentence and names to Anthropic, so Apple's rule 5.1.2 asks for permission first.

**How names are matched today** (`words`, `namePart`, `withoutJoinedPreposition`, `voiceNameHints` in `voiceNames.ts`): vowel signs and tatweel removed; أ إ آ ٱ → ا, ى → ي, ة → ه; the article and joined prepositions (ال، بال، وال، لل، ل، ع) taken off; a player is named only by his whole name or one whole word of it; one letter off only *suggests*.
What is missing, and what to do about it:

| Gap | Example | Proposal |
| --- | --- | --- |
| **The roster in Latin letters, the referee speaking Arabic** | "Ahmad Saleh" said «أحمد» or «صالح» | The rules can't do it and should not guess a transliteration. **A field "how it is said" per player** (one or two Arabic forms), filled once by the coach. It also feeds the recogniser's hints. Owner decision |
| **Nicknames** | «حمودة» for محمد, «أبو علي» | The same field. Without it a nickname is a question |
| ؤ and ئ | «مؤمن» written «مومن» | Fold ؤ → و and ئ → ي in `words()`, with the web app's tests. Small, separate change |
| Recognisers write names as common words | «ليث» heard «ليس», «صالح» as "in favour of" | Hints to the recogniser; the question when the word is not a name part. Never fuzzy matching that decides |
| Two players share a word | «محمد», «الحسن» | Already a question; the team colour said with it picks one |

**Keeping wrong actions near zero.** A wrong goal costs more than ten repeated sentences ([voice-experiments.md](voice-experiments.md#what-is-counted)). In layers:
1. The rules answer only when every guess of the recogniser agrees, nothing was corrected or negated, and no number was said.
2. Only exact whole-word name matches decide; anything near is a suggestion.
3. Only players on the pitch can be named, except in a swap; a swap is only between teams; a scorer is never moved into the assister's place or back (the web app's rules, tested).
4. `refusal()` checks the command against the match **at the tap**, not when it was said.
5. The confirmation shows the action and the player large, in Arabic, with the team's colour. The Confirm button is never where the thumb lets go of the voice button, and touches are ignored for half a second after the sheet appears.
6. Wrong actions are counted **before** the confirmation, in every experiment, and one goal read as an own goal (or the other way) fails a candidate.

## The first workflow

Hold to talk. One owner of the microphone at a time: while the button is held the recogniser has it; the app's "Start listening" (the measuring session for continuous listening) and voice can't run together, because two recorders on Samsung phones are a known problem ([issue 1416](https://github.com/software-mansion/react-native-audio-api/issues/1416)).

```
 hold ─► opening ─► listening ─► recognising ─► understanding ─► confirm ─► record()
  │        │ 3 s       │ 15 s       │ 3 s            │ instant      │ a tap     │
  │        └─────── any failure, release too early, app left ──► message, nothing saved
  └─ the Moment (time, clock, command id) is taken here, at the press
```

| State | What the referee sees (Arabic first; final words by a referee) | Leaves when | Time limit |
| --- | --- | --- | --- |
| **Ready** | A microphone button beside the match buttons. Greyed with a reason when voice can't work (see errors) | Pressed | |
| **Opening** | The button pressed; the **Moment is taken now**, as for a tap on "Goal" | The recogniser says it is live: a short buzz, "احكي…" ("Speak…") | 3 s, then "The microphone didn't start" |
| **Listening** | Live text as it comes, a level bar, "عم بسمع" ("Listening") | Released. A release within 0.3 s: "Hold the button while you talk", nothing else | 15 s, then it ends as if released, marked cut off |
| **Recognising** | The text, a spinner | The final text | 3 s after release, then "Didn't understand in time" with what came |
| **Understanding** | Nothing to see | Command, question or nothing | Rules: instant. Claude, later and online only: 5 s, then the question |
| **Confirm** | «هدف — ليث (أخضر) · تمريرة خالد» large; what was heard small below; **تأكيد** (Confirm), **تعديل** (Edit: the usual dialog, filled in), **إلغاء** (Cancel). For a question: «مين؟» with the players as buttons | A tap. **No countdown and no automatic save** | None. After two minutes it shows how long ago it was said |
| **Saved** | The usual line with Undo, as after a button | | |

| Error | When | What the referee sees | What is counted |
| --- | --- | --- | --- |
| Nothing heard | No speech, empty text, `ERROR_SPEECH_TIMEOUT`, `ERROR_NO_MATCH` | «ما سمعت إشي» ("Heard nothing") with Try again and the buttons | Capture: was there a level? Recognition only if there was |
| Unsure | The guesses disagree, a word is not a name part | The question, with every player any guess names | Recognition: "asked" |
| Two possible players | A shared first or family name | «مين قصدك؟» with both, and "someone else" | "asked" |
| Nothing understood | No action word | «شو صار؟» ("What happened?") with the action buttons | "missed" |
| Not possible now | `refusal()`: clock not running, player not on the pitch, cards off | The reason in words; Confirm off, Edit on | Not a recognition error |
| No network | Only for B, E to H, or Claude | First version: never asked. Later: "No connection", and the question | Neither |
| Recogniser missing, Arabic not installed | `isRecognitionAvailable` false, `ERROR_LANGUAGE_NOT_SUPPORTED` / `UNAVAILABLE` | **Before the match**, at the voice settings: "Arabic voice is not installed on this phone", with the download. In the match the button is greyed | Setup, not a match event |
| Microphone taken | `ERROR_RECOGNIZER_BUSY`, `ERROR_AUDIO`, a call | «المايك مشغول» ("The microphone is busy") | Capture failure |
| No permission | Denied or blocked | What to allow, and a way to the settings | Setup |
| App left | While opening, listening or recognising | Listening is cancelled and its text thrown away. The confirm sheet stays, unsaved, until a tap | Capture: "interrupted" |

**Why nothing is ever saved without the tap.** No experiment can show a wrong-action rate of zero; with no error in *n* tries the true rate can still be about 3/*n*. A goal that the server has already received is harder to take back than a sentence to repeat. A tired referee confirms what he sees, so what he sees must be large and plain. The web app's auto-save is not carried over: [one-mobile-app.md](one-mobile-app.md#from-sound-to-the-log) already says so, and this document keeps it.

**Nothing about voice goes to the server.** The command is the same `Action` and `Moment` a button makes, through the same `record()`; the sync design's command ([section 6.1](../../../docs/superpowers/specs/2026-12-04-match-sync-design.md)) has no field for where it came from, and needs none. The heard text stays on the phone and is thrown away with the sheet.

### Capture and recognition, kept apart

With a recogniser that opens its own microphone, the capture engine's numbers (share of audio received, gaps) say nothing about hold to talk. So each press gives one record on the phone, with counts and times only, never words or sound (as the web app's `voiceMetrics.ts`):

- **Capture:** press to live, whether a level above silence came while held, how listening ended (released, cut off, error code, app left).
- **Recognition**, only for presses whose capture worked: words came or not, release to final text, the interpreter's result (command, question, nothing), what the referee did (confirmed, edited, cancelled), whether he changed the player.

A press that failed to capture is never a recognition miss, and a misheard sentence is never a capture failure. In the experiments the same split holds: a row whose sound did not arrive is marked as such and left out of the recognition numbers.

## The deciding experiment

**R0, done on 2026-12-05.** On the Galaxy A23: which recogniser is the default, and does any recogniser an app can use offer Arabic offline? **No:** neither Google service has Arabic installed or offers it for download, and Samsung's is closed to other apps ([results](voice-experiments.md#the-experiments-1)). So A is out on this phone, and the owner chooses between B and E to H before anything else is built.
The probe ([tools/r0-probe](../tools/r0-probe/README.md)) runs in a minute on any Android 14 phone over adb: run it on a referee's phone before assuming the same there, and again after Speech Services by Google updates.

**R1, an hour, one person.** As written it needs offline Arabic, so **it can't run on the A23**. With the owner's yes it runs online instead (B): the same steps with aeroplane mode off, the owner's own voice only, every sentence going to Google. **Prepared:** [tools/r1-online](../tools/r1-online/README.md) asks the recogniser directly instead of the keyboard, so it also records the time from the end of speech to the text, every error code, and the restart gaps of back-to-back listening; first it checks with silence alone whether `ar-PS` is taken online at all. ([voice-experiments.md](voice-experiments.md#the-experiments-1), refined): aeroplane mode, keyboard microphone, the 74 sentences of [voice-sentences.tsv](voice-sentences.tsv) read once by a Levantine speaker, phone in the hand, quiet room. Only the text is kept. Then `npm run score:voice -- r1.tsv --rules --by kind`: the rules make the commands from the heard text, and the tool counts the names written as the list spells them.

| R1 | Go on with A | Drop A |
| --- | --- | --- |
| Arabic offline | offered | not offered |
| Wrong actions after the rules | 0 | any between goal and own goal, or 2 or more |
| Names written as in the list | 70% or more | under 50% |
| Word errors | 25% or less | over 50% |

**R2** (the pitch, the same person, two readings) **and R3** (five speakers, at least two from Palestine, each the whole list) as in voice-experiments.md, with the same columns. 370 tries are enough to say "below 1%" about wrong actions; that is the bar for the first real match.

**Consent and recordings.** R0 to R3 store no sound: the reader reads, the recogniser writes, the text is kept, with a speaker number and a dialect, never a name. The sentences and players are invented, so the result files have no personal data and can go into the repository. Volunteers are adults, told what they read and what is kept, and can stop.

**Only if A fails, and only with the owner's approval:**
- **B:** R1 again with aeroplane mode off. It costs nothing, but every sentence goes to Google: the reader agrees to that first.
- **Cloud (E to H):** five adult volunteers record the list with the phone's own recorder, after agreeing in writing to which services hear it, and the day the files are deleted (proposal: within a week). The files never go into this repository, an issue or a pull request. A script outside the app sends the same files to each candidate and writes one column per recogniser.
  About 370 recordings of 3 s, **about 19 minutes of sound per service**: Google ~$0.30, OpenAI ~$0.06 to $0.11, Azure inside the free hours, Deepgram inside the free credit, ElevenLabs ~$0.08. **Under $1 in all**, plus accounts, a day of work for the script, and the volunteers' time.

## What is not known

- ~~Whether the A23 has offline Arabic at all.~~ **Answered by R0: it has none**, from any service an app can use.
- Whether Speech Services by Google on the A23 recognises Arabic **online** when an app asks: it reports no online languages at all. Only a real sentence answers it, and that sentence goes to Google (B, the owner's decision).
- Whether other referees' phones (other makers, newer Android, Pixels) have Arabic offline. The probe answers it per phone in a minute.
- **Any accuracy number for Palestinian or Jordanian commands, for any recogniser on the list.** The only published dialect numbers are for open models on TV speech (above). For names, none at all.
- Whether Android's offline recogniser honours `EXTRA_BIASING_STRINGS` for Arabic, and whether `expo-speech-recognition` 58.1.2 builds with React Native 0.88 and the New Architecture (its README names neither).
- Time to text for every candidate on our phone and at our pitch.
- Whether Google V2 bills a short request per second or rounds it up to 15 s, as older Google pricing did as far as remembered (not checked). Rounding would make E about four times dearer: still a few dollars.
- iPhone: everything. `SpeechTranscriber` has no Arabic; the rest needs an iPhone.
- Whether OpenAI's transcription prompt helps Arabic names; whether Deepgram's keyterms work for Arabic; ElevenLabs' retention outside enterprise contracts.
- The Moonshine community licence's exact terms.
- Whether there is mobile signal at the pitches. B and E to H depend on it.

## Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Run R0 and R1 on the A23 | **R0 done: no offline Arabic.** R1 can't run offline on this phone |
| 2 | **Now open:** the phone has no offline Arabic. B (Google online, free, as the web app's browser today) or a paid cloud service? | B for a trial with the owner's own voice only (R1 online); a cloud service behind our server before any other referee uses it, because then there is a contract and a retention setting |
| 3 | A field "how the name is said" per player | Yes. It is the only reliable answer to Latin rosters and nicknames, and it feeds the recogniser's hints |
| 4 | Auto-save without Confirm, as on the web | No, never in this app |
| 5 | Claude on the phone when online | Later (step 10), as a suggester with 5 s, after consent |
| 6 | The shared code: copy, `watchFolders`, or a package | Decide together with `packages/match-core` |
| 7 | Volunteers for R3, at least two from Palestine | Five adults, an evening |
| 8 | A cloud comparison with recorded voices | Only if A and B fail; under $1 and written consent |

## Sources

Android: [SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer), [RecognizerIntent](https://developer.android.com/reference/android/speech/RecognizerIntent), [ML Kit speech recognition](https://developers.google.com/ml-kit/genai/speech-recognition/android). iOS: [forum thread 797835](https://developer.apple.com/forums/thread/797835), [SpeechTranscriber](https://developer.apple.com/documentation/speech/speechtranscriber).
Libraries: [expo-speech-recognition](https://github.com/jamsch/expo-speech-recognition), [whisper.rn](https://github.com/mybigday/whisper.rn), [whisper.cpp](https://github.com/ggml-org/whisper.cpp); versions from npm on 2026-12-05.
Arabic evaluations: [Casablanca](https://arxiv.org/html/2410.04527v1) (Talafha et al., 2024), [N-shot benchmarking of Whisper on Arabic](https://ar5iv.labs.arxiv.org/html/2306.02902) (2023), [Flavors of Moonshine](https://arxiv.org/html/2509.02523v1) (2025).
Cloud: [Google languages](https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages), [Google pricing](https://cloud.google.com/speech-to-text/pricing), [Google data use](https://docs.cloud.google.com/speech-to-text/docs/data-usage-faq), [Azure languages](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support?tabs=stt), [Azure pricing](https://azure.microsoft.com/en-us/pricing/details/speech/), [Azure data](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security), [OpenAI pricing](https://developers.openai.com/api/docs/pricing), [OpenAI data](https://developers.openai.com/api/docs/guides/your-data), [Deepgram languages](https://developers.deepgram.com/docs/models-languages-overview), [Deepgram pricing](https://deepgram.com/pricing), [Deepgram trust](https://developers.deepgram.com/trust-security/), [ElevenLabs pricing](https://elevenlabs.io/pricing/api), [ElevenLabs zero retention](https://elevenlabs.io/docs/developers/resources/zero-retention-mode), [AWS languages](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html), [AWS pricing](https://aws.amazon.com/transcribe/pricing/).
Claude Haiku 5.5 prices: $0.10 / $0.50 per million tokens in and out (Anthropic's model table, read 2026-12-05).
