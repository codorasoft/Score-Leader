# R0 probe: which speech recognisers a phone has, and their languages

A diagnostic app of its own, not part of the referee app. Written for experiment R0 of
[voice-experiments.md](../../docs/voice-experiments.md#the-experiments-1); the results of 2026-12-05 on the Galaxy A23 are there and in
[r0-probe-2026-12-05.log](../../docs/r0-probe-2026-12-05.log).

## What it does

When opened it writes to the screen and to logcat (tag `R0PROBE`):

- the default recognition service (`voice_recognition_service`), `isRecognitionAvailable`, `isOnDeviceRecognitionAvailable`;
- every Android `RecognitionService`, and Samsung's own speech service if the phone has one;
- for the default recogniser, the on-device recogniser and each service: `checkRecognitionSupport` with no language, `ar-JO`, `ar-PS` and `ar-SA`,
  giving the languages installed, being downloaded, offered for download, and online, with the Arabic ones picked out;
- each recogniser's answer to the older language-details broadcast (`ACTION_GET_LANGUAGE_DETAILS`);
- whether Samsung's speech configuration provider answers an ordinary app.

## What it can't do

- **It holds no microphone and no internet permission** (`aapt2 dump permissions` lists only Samsung's `normal` config permission). It never calls
  `startListening` or `triggerModelDownload`. So it hears nothing, transcribes nothing, sends nothing and downloads nothing. The recognisers it asks are
  other apps; asking for their language lists does not start a download.
- Online support: Google's services on the A23 report no online languages for anything, so the probe can't tell whether Arabic works online.

## Build and run (Windows, Git Bash)

Android 14 or later. Needs the SDK (`platforms;android-35`, `build-tools;36.1.0`) and a JDK; no Gradle.

```sh
bash apps/referee/tools/r0-probe/build.sh <scratch folder>          # makes <scratch folder>/r0-probe.apk, signed with a throwaway key
adb install -r <scratch folder>/r0-probe.apk
adb logcat -c && adb shell am start -W -n com.scoreleader.r0probe/.ProbeActivity
sleep 20 && adb logcat -d -v time -s R0PROBE:I > r0.txt                # keep the phone unlocked while it runs
adb uninstall com.scoreleader.r0probe
```

Never put the APK or its key in the repository.
