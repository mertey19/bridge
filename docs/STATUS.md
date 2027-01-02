# Bridge 1.4.0-alpha.1

The [Safari connection guide](../README.md#connect-an-iphone-with-safari) covers QR pairing, transfers and separate media and slide permissions. The phone browser session is independent of native iOS pairing. Tests with desktop WebKit do not establish physical iPhone compatibility.

## Earlier Windows checks · 1.1.1

**Local preview for Windows x64.** The desktop, web companion, installer text, screenshots and guides use English. New desktop profiles default to English. Saved language choices and optional Turkish translations remain available. English is the Apple development language and fallback.

[Windows results](checks/windows-1.1.1.txt) · [Platform matrix](VERIFICATION.md) · [Maintenance notes](BRIDGE-1.1.1-STATUS.md) · [Upgrade guide](RELEASE-1.1.1.md)

## Verified on Windows

- The complete suite passed 62 Node tests with zero skipped and two Rust unit tests. Type checking, ESLint, the production UI, C# helpers, rustfmt, Clippy and release compilation passed. All seven supplied cases and the interruption suite passed three consecutive runs.
- Separate temporary Windows profiles communicated over loopback. The receiver restarted at 512 MiB during a 1 GiB transfer. Only the remaining 512 MiB crossed the connection. Both digests matched. The mixed-version check used real 1.0 code, retained grants and incomplete work, made a consistent database snapshot and opened a separate rollback copy.
- The [native UI](images/bridge.png) transferred a PDF and Unicode text. [Folder preview](images/folder.png) left the destination untouched until approval. [Local recovery](images/recovery.png) preserved both versions after removing the pairing. Unresolved conflicts remain visible across restarts without multiplying copies.
- A three-slide PowerPoint deck moved from slide 1 to 2 and back, blacked out, returned, rejected a command while the test editor was active and exited. A dedicated Chrome player paused and resumed. Duplicate commands were rejected. System volume was read only.
- Windows clipboard formats passed in memory. The input helper rejected unauthorized, stale and revoked sessions and stopped after losing heartbeats. No real keyboard input was generated.

## Outstanding checks

- The private clipboard station failed with Windows error 5 before clipboard access. The complete iPhone → Share → Windows → Ctrl+V → PDF return flow remains unverified. [Device test plan](DEMO.md)
- The Mac desktop, Keynote, TextEdit, SwiftUI client, Share extension, iOS simulator and physical iPhone and iPad builds need Xcode and corresponding hardware. Camera, document scanning, actual input, screen locking, background refresh, Safari and Shortcuts have no device result.
- Reconnection used real local TLS with alternate ports and test-only address mapping. Wi-Fi roaming, multicast delivery, sleep and a LAN without internet access remain untested.
- Windows packages are unsigned. Installation, upgrade and removal through NSIS still require a disposable Windows environment. See [Bridge checks](https://github.com/mertey19/bridge/actions/workflows/bridge.yml) for CI results by commit. This preview has no public release or store submission.
