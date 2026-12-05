#!/usr/bin/env bash
# Builds the R1 online test APK with the Android SDK's own tools: no Gradle, no dependencies.
# Usage: bash build.sh <output folder>
# Windows (Git Bash): the SDK tools are .bat/.exe. Android 14 or later (minSdk 34).
# Needs ANDROID_SDK (default E:/Android/Sdk) with platforms;android-35 and build-tools;36.1.0,
# and a JDK (default Android Studio's, E:/Android/AndroidStudio/jbr).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?output folder}"
sdk="${ANDROID_SDK:-E:/Android/Sdk}"
jdk="${JDK:-E:/Android/AndroidStudio/jbr}"
bt="$sdk/build-tools/36.1.0"
jar="$sdk/platforms/android-35/android.jar"

rm -rf "$out" && mkdir -p "$out/classes" "$out/dex" "$out/assets"
# The sentences and invented players of the recognition tests, as the scorer reads them
cp "$here/../../docs/voice-sentences.tsv" "$out/assets/"
"$jdk/bin/javac" -encoding UTF-8 -source 11 -target 11 -Xlint:-options -Xlint:deprecation -classpath "$jar" -d "$out/classes" \
  "$here/src/com/scoreleader/r1online/OnlineActivity.java"
"$bt/d8.bat" --release --min-api 34 --lib "$jar" --output "$out/dex" $(find "$out/classes" -name '*.class')
"$bt/aapt2" link -o "$out/unsigned.apk" -I "$jar" --manifest "$here/AndroidManifest.xml" -A "$out/assets" \
  --min-sdk-version 34 --target-sdk-version 34 --version-code 1 --version-name 0.1
(cd "$out/dex" && "$jdk/bin/jar" --update --no-manifest --file ../unsigned.apk classes.dex)
"$bt/zipalign" -f -p 4 "$out/unsigned.apk" "$out/aligned.apk"

# A throwaway key made for this build only; never committed.
"$jdk/bin/keytool" -genkeypair -keystore "$out/probe.keystore" -storepass r1online -keypass r1online -alias probe \
  -keyalg RSA -keysize 2048 -validity 30 -dname "CN=R1 online test" >/dev/null 2>&1
"$bt/apksigner.bat" sign --ks "$out/probe.keystore" --ks-pass pass:r1online --out "$out/r1-online.apk" "$out/aligned.apk" 2>/dev/null \
  || "$bt/apksigner" sign --ks "$out/probe.keystore" --ks-pass pass:r1online --out "$out/r1-online.apk" "$out/aligned.apk"
"$bt/aapt2" dump permissions "$out/r1-online.apk"
echo "built $out/r1-online.apk"
