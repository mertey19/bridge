<p align="center">
  <img src="apps/desktop/src-tauri/icons/icon.png" width="76" alt="" />
</p>
<h1 align="center">Bridge</h1>
<p align="center">Move files between your devices, review folder changes and run a slide show over your local network.</p>
<p align="center">
  <a href="#get-started-on-windows">Get started</a> ·
  <a href="#share-and-recover-files">Sharing</a> ·
  <a href="docs/APPLE.md">iPhone &amp; iPad</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="docs/VERIFICATION.md">Test results</a>
</p>

**1.1.1-alpha.1** · Local Windows x64 preview · [Release notes](docs/RELEASE-1.1.1.md) · [Known limitations](docs/STATUS.md)

Bridge sends files directly between paired devices. No account or cloud storage is required. If a transfer stops, the receiver tells the sender where to resume. Bridge checks the completed file against its SHA-256 digest before putting it in the inbox.

![A PDF received and text sent between two test devices in Bridge for Windows](docs/images/bridge.png)

> The Windows tests use separate profiles on one computer. A 1 GiB transfer resumed from 512 MiB after a receiver restart. Physical iPhone and iPad transfers, macOS builds and pasting into Paint or Word still need verification. Use test files on a private network.

<details>
<summary>See pairing, dark mode, presentation controls and folder preview</summary>

| Connect a device | Dark mode |
| --- | --- |
| ![Pairing](docs/images/pairing.png) | ![Transfer history in dark mode](docs/images/dark.png) |
| **Presentation remote** | **Review before applying** |
| ![Presentation controls](docs/images/remote.png) | ![Folder change preview](docs/images/folder.png) |

[See the narrow layout at 375 pixels](docs/images/narrow.png)

</details>

## Get started on Windows

Builds are in the local `out` directory. This preview has no public release. Both packages are unsigned and require WebView2.

| Package | How to run it |
| --- | --- |
| `Bridge-Tauri-Windows-x64.zip` | Extract into an empty folder. Keep `bridge.exe` beside `runtime` and launch it. Node.js is included. |
| `Bridge-Tauri-Setup-x64-unsigned.exe` | Windows installer for a disposable test account. A clean installation and upgrade still need verification. |

Compare the package with `out/SHA256SUMS` using `Get-FileHash`. When upgrading, quit Bridge and back up your profile and shared folders first. [Read the upgrade and rollback guide](docs/RELEASE-1.1.1.md).

1. **Choose your network.** Bridge starts on this computer only. In **Settings → Network interface**, choose your private IPv4 address. Select **Quit** and reopen Bridge.
2. **Pair the devices.** Choose **Connect your first device → Create QR code**. Scan it on the other device or use **Connect manually**. The invitation lasts two minutes. Keep the local browser login code private.
3. **Check the fingerprint.** Compare the device name and certificate fingerprint before you approve the request. New pairs can offer files. Enable other features individually under **Devices → Permissions**.
4. **Send a file.** Drop files on the destination device and select **Accept** on the receiver. Check **Inbox** for the completed files.

If pairing stalls, check Wi-Fi client isolation and access to port `47361/TCP`. Bridge leaves firewall rules unchanged. After an address change, use **Permissions → Update connection**. Bridge verifies the device certificate before saving the new address.

New desktop profiles start in English. **Settings** also offers Turkish. Saved language choices are preserved.

## Share and recover files

**Review folder changes.** Under **Sync**, choose a folder and direction, then **Save → Preview**. In **Receive only**, a missing local file appears as **Missing · Restore**. Choose **Apply** to bring it back. Two-way mode asks separately about missing files. Deletion propagation is off by default.

**Resolve a conflict.** When both originals differ, **Keep both** saves a separate copy and leaves the conflict visible. **Use remote version** backs up the local file before replacing it. **Keep local version** leaves the other device in control of its own copy. Review and accept the update there to finish.

**Recover an older version.** Open **Sync → Local recovery** even if you have forgotten the device. When the original name is taken, Bridge restores under a new name. For an untracked backup, inspect the size and digest before choosing a new filename.

![Restoring a previous version after removing a device](docs/images/recovery.png)

**Send a photo and return a PDF.** This is a device test to try after [setting up the iOS client](docs/APPLE.md). Enable **Clipboard** for the phone on Windows. From Photos choose **Share → Bridge → Queue for clipboard delivery**. On Windows choose **Accept**, then **Copy to clipboard**. Wait for **Copied to clipboard** before pressing Ctrl+V. You can retry or **Save as file** if copying fails. To return a PDF, drop it on the phone’s card and accept it with Bridge open on the phone.

Clipboard images are limited to 20 MiB and 36 million pixels. Send the original as a file to preserve a larger image. For links, check the destination domain before choosing **Open**. If the source goes offline you can still copy an available, authorized link.

**Run a presentation.** Grant **Presentation** on the target computer and open a single PowerPoint presentation. Choose **Remote → Presentation** on the other device. **Black out** hides the slide and **Show slide** restores it. Bring the slide show back to the foreground if Bridge rejects a command. Playback, system monitoring and remote input each require separate permission. Windows input is limited to a locally approved Notepad session.

## Build from source

The desktop uses React and TypeScript in a browser or a Tauri 2 window. Rust handles the tray, native dialogs and a restricted set of commands. A local Node.js service handles peer connections, transfer state and SQLite. The [Apple client](apps/apple) uses SwiftUI and shares BridgeKit with its Share extension.

For the browser interface, use Node.js 24.12 or later and npm. Run these commands from the repository root.

```powershell
npm.cmd ci --no-fund --no-audit
npm.cmd run build
npm.cmd start
```

Open the printed local URL and enter the single-use code. To listen on a private network, list interfaces with `node apps/desktop/server.mjs --addresses` and pass your address to `npm.cmd start -- 192.168.1.25`. Closing the tab leaves the service running. Stop it with Ctrl+C in the terminal.

### Windows desktop

Use Rust stable for MSVC with Clippy and rustfmt, Visual Studio C++ Build Tools, the Windows SDK, .NET Framework x64 C# compiler, WebView2 and Chrome. Set `BRIDGE_BROWSER` for a custom Chromium path. Allow 3 GiB of free space for the large test and keep the Git history for old-client comparisons.

```powershell
npm.cmd run test:peers
node --test tests/Bridge-1.1-regresyon.test.mjs
.\scripts\verify.ps1 -Native -Large
npm.cmd run test:native
npm.cmd run native:build
node scripts/native.mjs --portable
node scripts/release.mjs
```

[Windows integration checks](docs/VERIFICATION.md) cover PowerPoint, media, input and the clipboard. Run interactive checks only in an isolated test session.

### macOS and iOS

Use a Mac with Xcode, XcodeGen, an iOS 17 or later simulator, Chromium, Node.js and Rust. The default project can be generated without private signing settings.

```bash
npm ci --no-fund --no-audit
bash scripts/verify.sh --native
```

[Apple setup and Shortcuts](docs/APPLE.md) · [Protocol v1](docs/PROTOCOL.md) · [Security and data retention](docs/SECURITY.md) · [Maintenance log](docs/BRIDGE-1.1.1-STATUS.md) · [Demo guide](docs/DEMO.md)

Bridge is distributed under the [MIT license](LICENSE). See the [dependency notices](docs/THIRD_PARTY.md) and the licenses included with packaged runtimes.
