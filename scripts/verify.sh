#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in node npm; do command -v "$tool" >/dev/null || { echo "$tool required"; exit 1; }; done
export BRIDGE_BROWSER="${BRIDGE_BROWSER:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
test -x "$BRIDGE_BROWSER" || { echo 'Set BRIDGE_BROWSER to your Chromium executable'; exit 1; }
test -d node_modules || npm ci --no-audit --no-fund
npm run build
npm run lint
npm run package
npm test
if [[ "${1:-}" == --native ]]; then
 for tool in cargo xcodegen xcodebuild; do command -v "$tool" >/dev/null || { echo "$tool required"; exit 1; }; done
 cargo fmt --all -- --check
 cargo clippy --workspace --all-targets -- -D warnings
 cargo test --workspace
 cargo build --release
 cd apps/apple
 xcodegen generate
 xcodebuild -project Bridge.xcodeproj -scheme Bridge -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build-for-testing
fi
