#!/usr/bin/env bash
# What a release APK of this app must look like. Reads the finished file, not the settings it was built from.
# Usage: scripts/check-apk.sh path/to/app-release.apk     (needs ANDROID_HOME with build-tools in it)
set -euo pipefail

apk=$1
build_tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
aapt2=$build_tools/aapt2
badging=$("$aapt2" dump badging "$apk" | tr -d '\r')
manifest=$("$aapt2" dump xmltree --file AndroidManifest.xml "$apk" | tr -d '\r')
files=$(unzip -Z1 "$apk")
problems=0

ok() { echo "ok       $1"; }
bad() { echo "PROBLEM  $1"; problems=$((problems + 1)); }
check() { # check <what> <text> <pattern that has to be there>
  if grep -qE -- "$3" <<<"$2"; then ok "$1"; else bad "$1"; fi
}
check_absent() { # check_absent <what> <text> <pattern that must not be there>
  if grep -qE -- "$3" <<<"$2"; then bad "$1"; else ok "$1"; fi
}

# The whole list, so that a library that brings a new permission along is noticed. INTERNET is not in it on purpose.
# The last one is the app's own, from AndroidX, and lets nobody else send it broadcasts.
expected=$(sort <<'LIST'
android.permission.FOREGROUND_SERVICE
android.permission.FOREGROUND_SERVICE_MICROPHONE
android.permission.MODIFY_AUDIO_SETTINGS
android.permission.POST_NOTIFICATIONS
android.permission.RECORD_AUDIO
com.example.refereedemo.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
LIST
)
found=$(sed -nE "s/^uses-permission[^:]*: name='([^']+)'.*/\1/p" <<<"$badging" | sort)
if [ "$found" = "$expected" ]; then
  ok "exactly the expected permissions"
else
  bad "other permissions than expected (< expected, > in the APK)"
  diff <(echo "$expected") <(echo "$found") || true
fi

check_absent "no INTERNET permission" "$badging" 'android\.permission\.INTERNET'
check_absent "not debuggable" "$badging" '^application-debuggable'
# 0x80 is ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE, and nothing else is asked for.
check "foreground service of the microphone type" "$manifest" 'foregroundServiceType\(0x[0-9a-f]+\)=0x0*80$'
check "no backup of the app's files" "$manifest" 'allowBackup\(0x[0-9a-f]+\)=false'
check "native code for arm64-v8a, with the audio library" "$files" '^lib/arm64-v8a/libreact-native-audio-api\.so$'
check "SQLite for arm64-v8a, where the matches are" "$files" '^lib/arm64-v8a/libexpo-sqlite\.so$'
check "the app's JavaScript is inside" "$files" '^assets/index\.android\.bundle$'

echo "$(wc -c <"$apk") bytes, native code for: $(sed -nE 's#^lib/([^/]+)/.*#\1#p' <<<"$files" | sort -u | xargs)"
[ "$problems" -eq 0 ]
