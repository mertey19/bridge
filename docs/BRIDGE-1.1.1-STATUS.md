# Bridge 1.1.1 maintenance record

Work began on `main` at `30deface1446c891c57a7c2047cae80d414d40b2` with an existing local 1.1.0-alpha.1 working tree, Apple 1.1.0 (2), protocol v1 and SQLite `user_version=1`. The [previous local run](checks/windows-1.1.txt) passed 39 Node and two Rust tests. The earlier 1.0 and 1.1 artifacts were kept separately. No remote release is implied.

## Reproduction

The seven supplied cases were added verbatim to `tests/Bridge-1.1-regresyon.test.mjs`. Their Turkish names and Unicode payloads are retained to make comparisons reproducible. Each run used separate temporary identities and Windows key protection over loopback.

```powershell
npm.cmd ci --no-fund --no-audit
node --test tests/Bridge-1.1-regresyon.test.mjs
```

The first run on the local working tree passed six. B11-07 reproduced two clean previews for different original files. The original 1.0 review also reported failures in 01, 02 and 05. The intervening local 1.1 work had already addressed those narrower cases. Expanded tests then exposed additional failures.

## Findings and fixes

| Case | Initial behavior and cause | Implementation and expected behavior | Rerun and residual risk |
| --- | --- | --- | --- |
| B11-01 | Supplied case passed. Rejecting a plan returned INVALID. | `sync.mjs` and `app.tsx` consume rejected plans and recheck content, direction and destination before restoring once. | `maintenance.test.mjs` passed rejection, source changes, competing destination writes and three idle passes. Physical disk removal remains untested. |
| B11-02 | Supplied case passed. Interruption just before moving the old file could leave a staged replacement and an abandoned record. | `recovery.mjs` verifies locations and both digests before completing a valid interrupted operation. Local records are independent of current grants. | `recovery.test.mjs` passed six stages with three interruptions each and two reopens. `maintenance.test.mjs` retained a third file across four offline and revocation paths. Other filesystems still need coverage. |
| B11-03 | Receiver decisions passed. Earlier queue tests did not observe the sender’s actual IDs. | `OutgoingTransfer.swift`, `QueueEntry.swift` and `Client.swift` share the same upload and lease logic. `DeliveryTests.swift` observes the request identity, offsets and bytes. Only explicit resend after a terminal decision gets a new ID. | Receiver cases passed. The Swift transport tests are written but have no simulator or hardware result. |
| B11-04 | The supplied size test passed. It covered only metadata. | `clipboard.mjs`, `ClipboardImage.swift`, `Client.swift` and `app.tsx` check byte and pixel ceilings and preserve binary PNG data. | `upgrade.test.mjs` passed both thresholds and one beyond each. `desktop.test.mjs` compared real PNG bytes. Memory formats passed. HEIC, device memory pressure and real paste remain open. |
| B11-05 | Same-pin port change passed. A wrong listener and a forgotten pending pairing could still be accepted. | `peer.mjs` validates the endpoint over pinned TLS and checks whether the pairing was invalidated before committing. The Apple manual update now redeems the invitation and awaits approval before saving. | `maintenance.test.mjs` passed refusal, pending, port changes, wrong listener, namesake and forget races. Test-only address mapping routed private candidates to real loopback TLS sockets. Physical Wi-Fi roaming remains open. |
| B11-06 | Cleanup passed. Decline was reported as used and one-way monitoring timed out because the UI checked the local grant. | `store.mjs`, `peer.mjs` and `app.tsx` distinguish terminal outcomes, check content availability, explain offline links and use current remote grants. | `desktop.test.mjs` and `bridge11.test.mjs` passed asymmetric monitoring, reverse denial, stale removal, retry, duplicate protection, external deletion and offline link checks. Real paste remains open. |
| B11-07 | Supplied case failed. A preserved copy was mistaken for agreement between the originals. | `sync.mjs` and `app.tsx` track verified originals separately from conflict copies and expose per-path decisions. | Both application orders, three extra passes, restart, old false state, resolution, two empty passes and a later edit passed. Simultaneous changes require a fresh preview. |

The old repeat-conflict check in `tests/bridge11.test.mjs` now requires the exact differing path and zero new data blocks in place of a misleading check mark. The original file assertions remain. The supplied seven cases were left unchanged. Desktop selectors follow the English default and also check switching to Turkish and back.

## Repeatable checks

```powershell
node --test --test-concurrency=1 tests/Bridge-1.1-regresyon.test.mjs tests/maintenance.test.mjs tests/bridge11.test.mjs tests/recovery.test.mjs tests/features.test.mjs
node --test --test-concurrency=1 tests/desktop.test.mjs tests/upgrade.test.mjs
1..3 | ForEach-Object {
  node --test --test-concurrency=1 tests/Bridge-1.1-regresyon.test.mjs tests/recovery.test.mjs
  if ($LASTEXITCODE) { throw "Regression run $_ failed" }
}
.\scripts\verify.ps1 -Native -Large
```

All three repeat runs passed 14/14. The full Windows run collected all seven cases and passed 62/62 Node tests and two Rust tests. [Windows evidence](checks/windows-1.1.1.txt) · [Verification by platform](VERIFICATION.md) · [Apple prerequisites](APPLE.md)
