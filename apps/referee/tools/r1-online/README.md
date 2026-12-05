# R1 online test

A small Android app, separate from the referee app, for experiment R1 of [voice-experiments.md](../../docs/voice-experiments.md) run **online**: the phone's own speech recogniser (Speech Services by Google on the Galaxy A23), Palestinian Arabic (`ar-PS`), the sentences and invented players of [voice-sentences.tsv](../../docs/voice-sentences.tsv). R0 found no offline Arabic on that phone, so this is option B of [arabic-voice.md](../../docs/arabic-voice.md).

It is not part of the referee app and changes nothing in it.

## Nothing is sent without the owner's consent

| Launched with | What happens | What leaves the phone |
|---|---|---|
| nothing (the icon, or `am start` without a flag) | **The check:** which recogniser is the default, and which languages it reports for `ar-PS`, `ar-JO`, `ar-SA`, `ar-EG`, `ar` and `en-US`, as R0 did. Then it stops; there is no button that listens | **Nothing.** No microphone, no audio |
| `--es consent silence`, then **Agree** on the screen | The check, then **level 1:** about 3 s of *generated silence* for each of `ar-PS`, `ar-JO`, `ar-SA` and `en-US` (the control) through `EXTRA_AUDIO_SOURCE`. The answer says whether the online service takes the language: `LANGUAGE_NOT_SUPPORTED`/`UNAVAILABLE` (12, 13), or "heard nothing" (6, 7) | 4 × 3 s of silence to Google. No microphone, no voice |
| `--es consent spoken`, then **Agree** | Level 1, then **level 2:** the microphone permission is asked; each of the 74 sentences is shown, the owner taps Speak and reads it once; then **2 minutes** of back-to-back sessions, the owner saying sentences in any order | The owner's voice reading the 74 test sentences, and 2 minutes of the owner's speech, to Google |

The screen says exactly that before Agree, and **No** stops it. The app has **no INTERNET permission**: the recogniser service does any sending. It is free: Google's recogniser on the phone has no account, key or bill. Only text is kept; no audio is saved anywhere.

## What it measures

- **Arabic support:** the check (what the service reports) and level 1 (what it actually does with `ar-PS`).
- **Accuracy:** level 2 writes `r1-<time>.tsv`: the list with the columns `heard` (the top result, `-` when nothing was heard), `ms`, `error`, `ready_ms`, `first_partial_ms`, `alternatives` (up to 5, with confidence) and `lang`. Score it as the other R tests are:

  ```
  cd apps/referee
  npm run score:voice -- r1.tsv --rules --by kind,dialect
  ```

  `--rules` makes the commands from the heard text with the web app's own rules, as the phone would. **With perfect hearing those rules get 32 of the 73 sentences right, none wrong, and leave 41 open** (a fake table with `heard` = `say`, 2026-12-05): R1's numbers are read against that ceiling, not against 100%.
- **Latency:** `ms` is from the end of speech (`onEndOfSpeech`) to the text (`onResults`): what the referee waits. `ready_ms` and `first_partial_ms` are from the tap.
- **Failures:** every error code with its name, and a timeout of 20 s.
- **Continuous listening:** Android's recogniser stops after each sentence. The 2-minute run starts the next session at once and logs the **gap** from one session's end to the next being ready, and what each heard. That is the time a continuous, hands-free referee app would be deaf.

Everything is also in `r1-log-<time>.txt` and in logcat (tag `R1ONLINE`).

## Build and run

Needs the Android SDK and a JDK, no Gradle (as `r0-probe`):

```
bash apps/referee/tools/r1-online/build.sh <output folder>
adb install -r <output folder>/r1-online.apk
adb shell am start -n com.scoreleader.r1online/.OnlineActivity                         # check only
adb shell am start -n com.scoreleader.r1online/.OnlineActivity --es consent silence    # level 1, after the owner's yes
adb shell am start -n com.scoreleader.r1online/.OnlineActivity --es consent spoken     # levels 1 and 2, after the owner's yes
adb logcat -s R1ONLINE
MSYS_NO_PATHCONV=1 adb pull /sdcard/Android/data/com.scoreleader.r1online/files/ r1-results
adb uninstall com.scoreleader.r1online
```

`--es lang ar-JO` (or another `ar-…`) changes the language of level 2. Run it in a quiet room, phone in the hand, as R1 says.

## Tried so far

On the emulator (2026-12-05), never with Agree: the check ran and stopped; with `consent=silence` the screen asked, **No** was logged as refused, and Android's own log said no recognition was ever started. The emulator's older speech service answers the check with error 14 (`CANNOT_CHECK_SUPPORT`); the A23 answered it in R0. Nothing has been run on the phone.
