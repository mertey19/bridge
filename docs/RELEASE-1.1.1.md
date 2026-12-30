# Bridge 1.1.1-alpha.1

Local Windows x64 preview. The Apple marketing version is 1.1.1, build 3. Protocol v1 and SQLite user version 1 remain compatible with existing profiles. No public tag, release or store submission was made.

## Changes

- New desktop profiles use English. The browser, system tray, Windows helpers, installer and documentation use English. The Apple app uses English fallback keys. Turkish translations remain available.
- Missing files in receive-only shares require approval. An unresolved conflict stays visible until the originals agree. Repeated previews avoid duplicate copies and transfers.
- Local recovery survives revocation, forgetting a peer and interrupted replacement. Recovery does not re-enable sharing.
- Refreshing a known endpoint verifies its listener and preserves grants. One-way monitoring uses the permission given by the device being viewed.
- Clipboard and link history distinguish delivery, copy, decline, expiry and revocation. An offline source disables opening a link while retaining an authorized copy option.
- The Apple app and extension share delivery state. Simulator checks now require actual XCTest results. Apple execution is outstanding.

## Packages

Compare file sizes and SHA-256 values against `out/RELEASE.json` and `out/SHA256SUMS`. The local packages are unsigned. The portable app needs WebView2. Extract `Bridge-Tauri-Windows-x64.zip` into an empty directory and keep `bridge.exe` beside `runtime`. The separate browser builds require Node.js 24.12 or later.

The NSIS build is `Bridge-Tauri-Setup-x64-unsigned.exe`. Use an isolated Windows test account for installer testing. Building the installer provides no evidence of an installation, upgrade or uninstall. The disposable-runner test in `scripts/test-installer.ps1` is pending.

| Local package | Bytes | SHA-256 |
| --- | ---: | --- |
| `Bridge-Tauri-Setup-x64-unsigned.exe` | 25,942,579 | `37b754073fd3ad03541010b3d9c06c9b4275d24eb7031d70ca5b7eed9ca372ea` |
| `Bridge-Tauri-Windows-x64.zip` | 38,363,470 | `88a0d72ac728b3bd8f4ddde57dbbc05d92c10d2d345cac91f889357b0391b95c` |

These hashes identify the local build. Later rebuilds have their own manifests. To verify a fresh build, extract the portable ZIP into a new directory, then compare it with the application embedded in the installer. The checker reads the generated NSIS script and compares each file, allowing only Tauri’s expected bundle marker in the executable. It never runs the installer.

```powershell
Expand-Archive out/Bridge-Tauri-Windows-x64.zip -DestinationPath .build/portable-review
python -B scripts/check-nsis.py .build/portable-review .build/installer-review
foreach ($copy in 'portable-review','installer-review') {
  $env:BRIDGE_EXE = (Resolve-Path ".build/$copy/bridge.exe").Path
  node --test --test-concurrency=1 tests/native.e2e.mjs tests/restart.e2e.mjs
  if ($LASTEXITCODE) { throw "Package verification failed for $copy" }
}
Remove-Item Env:BRIDGE_EXE
```

## Upgrade safely

1. Choose **Quit** in the older version. Wait for file writes to stop. Keep a separate copy of the entire `%LOCALAPPDATA%\BridgeLocal` profile and every shared folder, including hidden `.bridge-undo-*` files. Protect these copies as private data.
2. The first upgrade from 1.0 takes a consistent SQLite snapshot including committed WAL changes via `VACUUM INTO`. The snapshot `before-1.1.sqlite` contains database records only. Keep the original profile backup and any newer files separately.
3. Open the new app. Review the device list, grants, pending jobs and local recovery records before reconnecting. Existing 1.1 data keeps the same schema version.

## Roll back in a separate profile

1. Quit Bridge and leave the newer profile untouched. Restore the pre-upgrade profile into a different directory. If a database restore is required, use a copy of the matching `before-1.1.sqlite` as `bridge.sqlite` in an empty recovery directory.
2. Restore copies of the same identity, Inbox, Private and relevant shared folders. Never mix WAL or SHM files from different snapshots. DPAPI requires the original Windows user. Keep newer deliveries safe outside this recovery directory.
3. Set `$env:BRIDGE_PROFILE_DIR` to the absolute recovery directory in a dedicated PowerShell session. Use the older portable executable with that copy only. Check absolute paths, pending work and old permissions before enabling network access. Run one version at a time.

The compatibility test uses 1.0 code from `a63b1cc`. A source ZIP without Git history can exercise the schema fixture but cannot reconstruct that revision.

[Verification](VERIFICATION.md) · [Maintenance details](BRIDGE-1.1.1-STATUS.md) · [Security](SECURITY.md)
