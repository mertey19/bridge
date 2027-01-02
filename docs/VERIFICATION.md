# Verification record

## Bridge 1.4.0-alpha.1 · Windows x64

- The full Node suite passed 77 tests with no skips. The four phone tests cover single-use invitations, replay and origin rejection, approval, expiration, binary chunks, collisions, messages, control permissions and revocation. Both Rust tests, type checking, ESLint, rustfmt and Clippy passed.
- `npm run test:phone` used Microsoft Edge for the desktop and Playwright WebKit for a mobile viewport. jsQR decoded the displayed QR. WebKit opened it, displayed the same six digits and exchanged multi-chunk data in both directions. The test compared the returned bytes, toggled permissions, disconnected, entered a new invitation manually and declined it. It checked layouts from 320 to 430 pixels wide.
- A separate Windows check paired WebKit with WebView2 launched from the extracted NSIS payload, compared the saved Inbox bytes, received a link and verified that quitting cleared an unsaved offer. Both native desktop tests passed, including a double launch. The test now waits for its own WebView2 profile to be released before deleting temporary data.
- A three-slide PowerPoint test moved from slide 1 to 2 and back, toggled blackout, rejected commands outside the show and exited. A silent Chrome playback session paused and resumed. The tests exercised real Windows helpers via native peers. The phone command dispatcher was tested separately with a controlled player.
- All 59 installed application files matched the payload. A per-user upgrade from 1.3.0-alpha.1 preserved the existing device identity. The unsigned local NSIS installer was 26,216,540 bytes with SHA-256 `fd5ec094825c0b6c4eb6a6a2a654cff68d63fb04b565154e7fb53fd4351f55a8`.
- Physical iPhone scanning, Wi-Fi reachability from a second device, Home Screen installation, Apple signing and macOS builds remain unverified. [Connection instructions](../README.md#connect-an-iphone-with-safari) cover the trust assumptions and transfer limits.

## Earlier verification · 1.1.1

**Bridge 1.1.1-alpha.1 · Windows x64**. The local test host ran Windows 10.0.26300, an AMD Ryzen 7 7435HS, 16,989,728,768 bytes of RAM, Node.js 24.18.0 and Rust 1.101.0. Distinct temporary identities and storage directories communicated over real TLS 1.3 sockets on IPv4 loopback. Device labels in the test output refer to those profiles.

[Windows test extract](checks/windows-1.1.1.txt) · [Seven maintenance cases](BRIDGE-1.1.1-STATUS.md) · [Apple setup](APPLE.md) · [Physical test plan](DEMO.md)

## Commands and results

Run from a checkout with Git history for the 1.0 comparison. Use a disposable profile for interactive checks. The full test requires the desktop build prerequisites listed in the [README](../README.md).

| Check | Command | Result |
| --- | --- | --- |
| Locked install | `npm.cmd ci --no-fund --no-audit` | Passed |
| Peer smoke test | `npm.cmd run test:peers` | Two independent processes, PDF in both directions, restart and revocation passed. |
| Supplied regressions | `node --test tests/Bridge-1.1-regresyon.test.mjs` | 6/7 before fixes, 7/7 after. TAP count gate passed. |
| Recovery repetition | `node --test --test-concurrency=1 tests/Bridge-1.1-regresyon.test.mjs tests/recovery.test.mjs` | Three consecutive runs passed 14/14 each. Includes six interruption points and interrupted upgrade with simulated ENOSPC. |
| Full verification | `.\scripts\verify.ps1 -Native -Large` | 62 Node tests passed with no skips. TypeScript, ESLint, production UI, C# helpers, rustfmt, Clippy with warnings denied, two Rust tests and release build passed. |
| Native UI | `npm.cmd run test:native` | Fresh WebView2 profile. Matched PDF bytes and Unicode text, checked preview before writing, recovered old content after forgetting, read volume and quit. |
| Input | `node --test tests/control.e2e.mjs` | Approval, heartbeat loss, stale session and revocation passed. No physical input. |
| Media | `node --test tests/media.e2e.mjs` | A dedicated Chrome profile played silent PCM. Pause, replay rejection and resume passed. Volume was read only. |
| Slides | `powershell.exe -NoProfile -STA -File scripts/test-presentation.ps1 -FocusTimeoutSeconds 75` | PowerPoint 1 → 2 → 1, blackout, restore, duplicate rejection, FOCUS while the test editor was active and exit passed. |
| Clipboard formats | `.\scripts\test-clipboard.ps1 -Memory` | Unicode, bitmap dimensions, opaque pixel and original PNG bytes passed in memory. |
| Private station | `.\scripts\test-clipboard.ps1` | Blocked by `CreateWindowStation error 5`. The helper returned 10 and the script failed before accessing the OS clipboard. |
| Build and bundle | `npm.cmd run native:build` and `node scripts/native.mjs --portable` | Passed. The generated installer uses English only. All 41 embedded application files matched the portable build after accounting for Tauri’s installer marker. |
| Extracted application | `node --test --test-concurrency=1 tests/native.e2e.mjs tests/restart.e2e.mjs` | Passed on both the portable ZIP and extracted NSIS payload. Both preserved identity and inbox across two launches. See the [package check](RELEASE-1.1.1.md). |
| macOS | `bash scripts/verify.sh --native` | Windows Git Bash exited 1 with `Set BRIDGE_BROWSER to your Chromium executable`. There is no macOS build result. |
| Apple | `bash scripts/apple.sh` | Windows Git Bash exited 1 with `xcodegen required`. No Swift build, simulator or device run. |

PowerPoint must be installed and idle. The script refuses to touch an existing session. It creates a temporary three-slide deck and test editor and checks actual slide positions. The media check requires Chrome with an available Windows media session. No personal documents, browser profiles or clipboard contents were used.

## Measurements

The final large run transferred 1,073,741,824 bytes in 4 MiB batches. The first receiver stopped at 536,870,912 bytes. After restart the sender transmitted exactly 536,870,912 more bytes. The test measured 11.738 seconds including restart and final digest reads. An earlier full run took 156.949 seconds, so the timing varied considerably. The final source and receiver both produced `aa2613e98cca91b60bd9d9678e1ea90a2cd9ea854d5375c21760eada1747840b`. Peak RSS was 156,655,616 bytes at the sender, 138,899,456 at the first receiver and 160,665,600 after restart.

For `node scripts/benchmark.mjs` two peers shared a Node process. In a 1.504 s idle sample the process used 74,563,584 bytes RSS and 1.06% of one CPU core. The 8 and 32 MiB transfers reached 66.12 and 80.30 MiB/s respectively. During the second transfer, 13 hello requests had a median of 16.74 ms and a p95 of 43.97 ms. These short local samples do not predict Wi-Fi performance.

Build `scripts/Metrics.cs` as `.build/Metrics.exe` and run `node scripts/metrics.mjs`. The 500 ms CPU sample was 16.41% in Bridge and 16.00% using Win32. RAM differed by 684,032 bytes. Disk use matched exactly and both reported a capacity of 480,379,211,776 bytes. The busiest Windows GPU Engine reported 1%. Independent GPU validation and temperature readings are unavailable.

## Additional checks

- The HTTPS web protocol passed with an isolated test CA, host and origin checks, cookies, CSRF, revocation and an upload-only Shortcuts grant. Safari, a device-trusted endpoint and actual Shortcuts requests remain untested.
- Desktop pairing exercised QR generation and manual entry. Discovery checks covered packet content, disabled loopback discovery and verified address changes. Test-only routing mapped two private IP candidates to local TLS listeners. Hardware roaming, sleep, multicast and a LAN with no internet access remain open.
- The upgrade used real code at `a63b1cc`, a WAL-consistent snapshot, transfers in both directions, two restarts and an isolated rollback copy. The schema fixture covers source archives without history. An actual NSIS install, upgrade and uninstall still require a disposable Windows account.
- Browser checks included English defaults, switching to Turkish and back, keyboard navigation, long names, search, filters, reduced motion, [dark mode](images/dark.png), [narrow layout](images/narrow.png), widths of 320, 375, 812 and 960 pixels and device pixel ratio 1.5. Native OS scaling, Narrator and VoiceOver are untested.
- Both workflow files and both project specs parsed as YAML. Git Bash syntax checks passed. Synthetic fixtures exercised the simulator selection, bundle ID and XCTest report checks, including empty and failed reports. The Apple resources have 147 matching keys. These checks provide no Swift compilation evidence.
- The [reference CI run](https://github.com/mertey19/bridge/actions/runs/52766087364) recorded Windows success, a cancelled macOS job and an Apple generation failure before compilation. This report covers local 1.1.1 testing. Check the [workflow history](https://github.com/mertey19/bridge/actions/workflows/bridge.yml) for GitHub results by commit.

## Platform matrix

The 74 routes below separate local coverage from end-to-end device results. The build and automation columns cover the whole route. A local pass applies only to the result described. Monitoring arrows point from the measured system to the viewer. Physical tests mean separate devices. The Windows checks above used actual desktop applications on one host.

### F01 Files

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `verify.ps1 -Native -Large` | PDF both ways, duplicate names, zero bytes, rejection, restart and digest | [Log](checks/windows-1.1.1.txt) | Real LAN and multi-file drag |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| Windows → iPhone | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| Windows → iPad | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| macOS → iPhone | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| macOS → iPad | Source only | Not run | Not run | Not run | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Xcode and device. Real LAN and multi-file drag |
| Windows → macOS | Source only | Not run | Not run | N/A | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Mac required. Real LAN and multi-file drag |
| macOS → Windows | Source only | Not run | Not run | N/A | Not run | Transfer a PDF both ways, interrupt and resume. | Unverified | — | Mac required. Real LAN and multi-file drag |

### F02 Clipboard

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `test-clipboard.ps1 -Memory` | PNG bytes and Unicode delivery, duplicate prevention and in-memory formats | [Log](checks/windows-1.1.1.txt) | Physical paste and oversized HEIC |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| Windows → iPhone | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| Windows → iPad | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| macOS → iPhone | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| macOS → iPad | Source only | Not run | Not run | Not run | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Xcode and device. Physical paste and oversized HEIC |
| Windows → macOS | Source only | Not run | Not run | N/A | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Mac required. Physical paste and oversized HEIC |
| macOS → Windows | Source only | Not run | Not run | N/A | Not run | Share text and a portrait image, then paste into a test document. | Unverified | — | Mac required. Physical paste and oversized HEIC |

### F03 Camera

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Capture, rotate, send and compare the received image. | Unverified | — | Xcode and device. Camera and device memory |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Capture, rotate, send and compare the received image. | Unverified | — | Xcode and device. Camera and device memory |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Capture, rotate, send and compare the received image. | Unverified | — | Xcode and device. Camera and device memory |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Capture, rotate, send and compare the received image. | Unverified | — | Xcode and device. Camera and device memory |

### F04 Remote input

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `node --test tests/control.e2e.mjs` | Approval, expiry, heartbeat and revocation | [Log](checks/windows-1.1.1.txt) | Notepad only. Typing, drag and lock untested |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Approve an empty test document. Check focus loss, lock and network loss. | Unverified | — | Xcode and device. Notepad only. Typing, drag and lock untested |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Approve an empty test document. Check focus loss, lock and network loss. | Unverified | — | Xcode and device. Notepad only. Typing, drag and lock untested |
| iPhone → macOS | Text only | Not run | Not run | Not run | Not run | Approve an empty test document. Check focus loss, lock and network loss. | Unverified | — | Xcode and device. TextEdit insertion, Accessibility and lock. No pointer support |
| iPad → macOS | Text only | Not run | Not run | Not run | Not run | Approve an empty test document. Check focus loss, lock and network loss. | Unverified | — | Xcode and device. TextEdit insertion, Accessibility and lock. No pointer support |

### F05 Media

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `node --test tests/media.e2e.mjs` | Pause, resume, replay rejection and read-only volume | [Log](checks/windows-1.1.1.txt) | Track changes, seeking and volume writes |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Confirm the player and test supported commands. | Unverified | — | Xcode and device. Track changes, seeking and volume writes |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Confirm the player and test supported commands. | Unverified | — | Xcode and device. Track changes, seeking and volume writes |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Confirm the player and test supported commands. | Unverified | — | Xcode and device. Track changes, seeking and volume writes |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Confirm the player and test supported commands. | Unverified | — | Xcode and device. Track changes, seeking and volume writes |

### F06 Document scan

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Scan multiple pages, rotate and compare the exported PDF. | Unverified | — | Xcode and device. VisionKit and device memory |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Scan multiple pages, rotate and compare the exported PDF. | Unverified | — | Xcode and device. VisionKit and device memory |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Scan multiple pages, rotate and compare the exported PDF. | Unverified | — | Xcode and device. VisionKit and device memory |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Scan multiple pages, rotate and compare the exported PDF. | Unverified | — | Xcode and device. VisionKit and device memory |

### F07 Links

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `npm test` | Preserved queries and fragments, preview, denial, duplicate and offline checks | [Log](checks/windows-1.1.1.txt) | Actual default browser launch |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| Windows → iPhone | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| Windows → iPad | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| macOS → iPhone | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| macOS → iPad | Source only | Not run | Not run | Not run | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Xcode and device. Actual default browser launch |
| Windows → macOS | Source only | Not run | Not run | N/A | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Mac required. Actual default browser launch |
| macOS → Windows | Source only | Not run | Not run | N/A | Not run | Review, decline, copy and open approved HTTPS links. | Unverified | — | Mac required. Actual default browser launch |

### F08 Folders

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `npm test` | Watch, preview, direction, stale plans, conflicts, recovery and revocation | [Log](checks/windows-1.1.1.txt) | 256 files and 16 path components per share |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| Windows → iPhone | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| Windows → iPad | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| macOS → iPhone | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| macOS → iPad | Source only | Not run | Not run | Not run | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Xcode and device. 256 files and 16 path components per share |
| Windows → macOS | Source only | Not run | Not run | N/A | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Mac required. 256 files and 16 path components per share |
| macOS → Windows | Source only | Not run | Not run | N/A | Not run | Compare nested folders, deny a proposal, resolve a conflict and restore. | Unverified | — | Mac required. 256 files and 16 path components per share |

### F09 Presentation

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `test-presentation.ps1` | PowerPoint navigation, blackout, focus rejection and exit | [Log](checks/windows-1.1.1.txt) | Separate controller and target |
| iPhone → Windows | Source only | Not run | Not run | Not run | Not run | Navigate a deck, change focus and exit. | Unverified | — | Xcode and device. Separate controller and target |
| iPad → Windows | Source only | Not run | Not run | Not run | Not run | Navigate a deck, change focus and exit. | Unverified | — | Xcode and device. Separate controller and target |
| iPhone → macOS | Source only | Not run | Not run | Not run | Not run | Navigate a deck, change focus and exit. | Unverified | — | Xcode and device. Keynote focus. No blackout support |
| iPad → macOS | Source only | Not run | Not run | Not run | Not run | Navigate a deck, change focus and exit. | Unverified | — | Xcode and device. Keynote focus. No blackout support |

### F10 Monitoring

| Route | Implementation | Build | Automation | Simulator | Physical | Command or manual check | Result | Evidence | Remaining gap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Windows → Windows (loopback) | Tested subset | Passed | Passed | N/A | Not run | `node scripts/metrics.mjs` | Asymmetric permission, revocation, CPU, RAM, disk and GPU counter | [Log](checks/windows-1.1.1.txt) | No temperature or independent GPU comparison |
| Windows → iPhone | Source only | Not run | Not run | Not run | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Xcode and device. No temperature or independent GPU comparison |
| Windows → iPad | Source only | Not run | Not run | Not run | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Xcode and device. No temperature or independent GPU comparison |
| macOS → iPhone | Source only | Not run | Not run | Not run | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Xcode and device. No temperature or independent GPU comparison |
| macOS → iPad | Source only | Not run | Not run | Not run | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Xcode and device. No temperature or independent GPU comparison |
| Windows → macOS | Source only | Not run | Not run | N/A | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Mac required. No temperature or independent GPU comparison |
| macOS → Windows | Source only | Not run | Not run | N/A | Not run | Compare counters over 500 ms, then disconnect. | Unverified | — | Mac required. No temperature or independent GPU comparison |
