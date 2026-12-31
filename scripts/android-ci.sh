#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$GITHUB_ACTIONS" == true && "$BRIDGE_RUNNER" == github-hosted ]]
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/35.0.0:$PATH"
image="system-images;android-35;google_apis;x86_64"
sdkmanager "platforms;android-35" "build-tools;35.0.0" "emulator" "$image" > /dev/null
echo no | avdmanager create avd --name bridge --package "$image" --device pixel_4
sudo chgrp "$(id -gn)" /dev/kvm
sudo chmod g+rw /dev/kvm
mkdir -p .build/android/classes
emulator -avd bridge -no-window -no-audio -no-snapshot -gpu swiftshader_indirect -no-boot-anim >.build/emulator.log 2>&1 &
emulator_pid=$!
trap 'kill "$emulator_pid" 2>/dev/null || true' EXIT
platform="$ANDROID_HOME/platforms/android-35/android.jar"
(
  cd .build/android
  sed '/<\/manifest>/i\    <instrumentation android:name=".TransferTest" android:targetPackage="org.bridgelocal.android"/>' ../../apps/android/AndroidManifest.xml > AndroidManifest.xml
  javac --release 8 -encoding UTF-8 -classpath "$platform" -d classes ../../apps/android/src/*.java ../../tests/android/TransferTest.java
  jar cf client.jar -C classes .
  d8 --min-api 29 --lib "$platform" --output . client.jar
  aapt package -f -M AndroidManifest.xml -I "$platform" -F base.apk
  aapt add base.apk classes.dex
  zipalign -f 4 base.apk aligned.apk
  keytool -genkeypair -alias debug -keystore debug.jks -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 3 -dname "CN=Bridge Test"
  apksigner sign --ks debug.jks --ks-pass pass:android --out test.apk aligned.apk
  apksigner verify test.apk
)
timeout 200 adb wait-for-device
for attempt in {1..100}; do
  if [[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]; then break; fi
  sleep 2
done
adb install .build/android/test.apk
node tests/android.e2e.mjs
