#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../apps/apple"
for tool in xcodegen xcodebuild xcrun python3; do
  command -v "$tool" >/dev/null || { echo "$tool required"; exit 1; }
done

check="$PWD/../../scripts/check-apple.py"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/bridge-checks.XXXXXXXX")
check_settings() {
  xcodebuild -project Bridge.xcodeproj -alltargets -configuration Debug \
    -sdk iphonesimulator -showBuildSettings -json | python3 "$check" settings "$1"
}

# Test the signing override without copying local identities or editing the user's spec.
mkdir -p "$scratch/apps/apple" "$scratch/protocol"
cp ../../protocol/offer.json "$scratch/protocol/"
cp -R App Share Tests Localization Bridge.entitlements project*.yml "$scratch/apps/apple/"
mkdir "$scratch/apps/apple/BridgeKit"
cp -R BridgeKit/Package.swift BridgeKit/Sources "$scratch/apps/apple/BridgeKit/"
cp Signing.example.yml "$scratch/apps/apple/Signing.yml"
(
  cd "$scratch/apps/apple"
  xcodegen generate --spec project-signed.yml
  check_settings com.example.personalbridge
)

if [[ -f Signing.yml ]]; then
  xcodegen generate --spec project-signed.yml
  check_settings local
else
  xcodegen generate
  check_settings org.example.bridge
fi

phone=$(xcrun simctl list devices available -j | python3 "$check" simulator)
result="$scratch/Bridge.xcresult"
xcodebuild -scheme Bridge -project Bridge.xcodeproj \
  -destination "platform=iOS Simulator,id=$phone" -parallel-testing-enabled NO \
  -resultBundlePath "$result" test
xcrun xcresulttool get test-results tests --path "$result" | python3 "$check" tests
echo "XCTest results saved to $result"
