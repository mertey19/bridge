# Bridge 1.1 preview history

The local 1.1.0-alpha.1 work followed `30defac`. Tests used `a63b1cc` as the older implementation. The 1.0 artifacts were kept separately. There was no remote 1.1 release. See the [1.1.1 maintenance record](BRIDGE-1.1.1-STATUS.md) for follow-up work.

| Area | Original observation | Change and result |
| --- | --- | --- |
| Baseline | Two temporary Windows profiles | Locked installation, peer check and 22 Node tests passed. |
| B11-01 | A common digest hid a missing local file. | `sync.mjs` checks existence and direction before skipping a file. |
| B11-02 | Removing access discarded undo state and returned UNAVAILABLE. | `recovery.mjs` and `store.mjs` keep independent local records. Three interruption points each passed three rounds with two reopens. |
| B11-03 | A previously rejected ID kept the original decision. | Receiver review and neighboring feature checks passed 15 cases in total. The Swift queue still required XCTest. |
| B11-04 through 07 | Damaged images, identity mismatch, duplicate copies and stale digests exposed four failures. | Changes to `clipboard.mjs`, `peer.mjs` and `sync.mjs` passed 20 focused checks. The later review exposed a separate false equality case. |
| Upgrade | Old code created one profile and an interrupted job. | After fixing a missing import, seven upgrade, UI and transport cases passed. |
| Apple | The earlier CI job failed before compilation when Signing.yml was absent. | Split the base and signed specifications. Xcode execution remained outstanding. |
| F08 | Mobile folder offers needed a separate approval. | Windows TLS tests verified permission and destination checks. The mobile flow remained untested. |
| F04 | Text-only target capability was missing. | Controller and feature checks passed 13 tests after the change. The TextEdit path needed a Mac. |
| Windows | Full local checks and packaging | 39 Node tests, two Rust tests, a restarted 1 GiB transfer, installer build and portable WebView2 test passed. |
| Mobile | Queue, reconnection, background refresh and translation work | 147 matching language keys. No hardware or simulator run. |

[Original test extract](checks/windows-1.1.txt) · [Historical release notes](RELEASE-1.1.md)
