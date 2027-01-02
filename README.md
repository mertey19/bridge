<p align="center">
  <img src="apps/desktop/src-tauri/icons/icon.png" width="76" alt="" />
</p>
<h1 align="center">Bridge</h1>
<p align="center">Move files between your devices, review folder changes and run a slide show over your local network.</p>
<p align="center">
  <a href="#get-started-on-windows">Get started</a> ·
  <a href="#share-and-recover-files">Sharing</a> ·
  <a href="#connect-an-iphone-with-safari">iPhone in Safari</a> · <a href="docs/APPLE.md">Native iOS</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="docs/VERIFICATION.md">Test results</a>
</p>

**1.4.0-alpha.1** · [Branch checks](https://github.com/mertey19/bridge/actions/workflows/bridge.yml?query=branch%3Atest%2Fbridge-1.4) · [Android](#android) · [iOS setup](docs/APPLE.md) · [Known limitations](docs/STATUS.md)

Bridge sends files directly between paired devices. No account or cloud storage is required. If a transfer stops, the receiver tells the sender where to resume. Bridge checks the completed file against its SHA-256 digest before putting it in the inbox.

![Three paired devices with a file delivered to the selected iPad](docs/images/recipients.png)

> This is a test branch. Use test files on a trusted network. Windows and macOS packages are unsigned. The Android build uses a debug key.

## Connect an iPhone with Safari

A Mac, an Apple developer account and a native phone app are optional for this mode. Connect the PC and iPhone to the same trusted home network. A wired PC works with a phone on Wi-Fi.

1. In the Windows app, choose **iPhone → Show QR code**. Pick the computer's home network address if more than one is available.
2. Scan the QR with Camera, open it in Safari and allow local network access if prompted. The invitation is single-use and expires in two minutes.
3. Compare all six digits. Choose **Approve** on Windows only if the numbers match. This opens a temporary session with **Files & text** enabled.
4. On iPhone, pick **Photos & videos** or **Files**. On the PC, choose **Save** to accept each item into **Inbox**. In the opposite direction, select **Choose files** on Windows, then **Get file → Save** in Safari. Keep the page open during transfers.
5. Use **Text or link** to send a message. Enable **PowerPoint** or **Media** on Windows separately for the corresponding controls. Keep one PowerPoint slide show in front. Start a supported Windows media player before using the media controls.
6. Choose **Disconnect** on either device when done. For a shortcut, use **Share → Add to Home Screen** in Safari. When you return to that address, create a fresh invitation on the PC, expand **Enter the invitation manually** and type the code.

| Share | PowerPoint | Media |
| --- | --- | --- |
| ![Safari file and text exchange](docs/images/phone-share.png) | ![Slide controls](docs/images/phone-slides.png) | ![Player and volume controls](docs/images/phone-media.png) |

**Network and privacy.** This mode listens on TCP 47363 on the selected private address only while an invitation or session is active. The regular desktop pairing QR is for native apps. The new QR opens a Safari page. Use your own trusted network with client isolation off. The page is served over local HTTP by default. Authenticated encryption protects message and file payloads, but someone who can change that initial page can compromise the session. Avoid shared networks and sensitive content. [See the security notes](docs/SECURITY.md) and [trusted HTTPS configuration](docs/APPLE.md#web-sharing-and-shortcuts).

**Limits.** One browser at a time, 256 MiB per file, up to eight offers and 512 MiB per direction, one hour per session and ten minutes without contact. Files on the phone are assembled in memory, so large videos depend on the available memory. The Home Screen shortcut needs Bridge running at the same address. Safari pairing is temporary. Folder sync, unattended clipboard access and remote keyboard input stay with the native clients.

To run the browser test on a Windows development computer with Edge, run `npm run build`, `node node_modules/playwright-core/cli.js install webkit` and `npm run test:phone` on a trusted LAN. The test uses a disposable desktop profile and decodes the visible QR before sending synthetic files through WebKit. Physical iPhone testing is still needed.

## What changed in 1.3

- **Choose a recipient** by selecting a device card or dropping files onto it. The Windows and macOS apps ask you to confirm the destination. Browser drops start an offer immediately. The receiver’s approval settings still apply.
- **Keep Mini Bridge nearby.** With the native app running, open Mini Bridge from the tray or press **Ctrl + Alt + B** on Windows or **⌘ + Option + B** on macOS. Pin the small window above other apps and drop a file there. Turn on **Minimize to tray** to keep Bridge running when you close the main window. Recent recipients appear first.
- **Watch a transfer** in either window. The route, percentage, throughput and remaining time use data reported by the peers. Pause, resume or cancel from the transfer row.
- **Make it yours.** Collapse the sidebar, choose one of four accent colors in Settings or follow the system theme. Inter ships with the app. Motion follows your system preference. Windows uses Mica and Acrylic where available.
- **Send from the gallery.** On iOS, choose a queued file and tap **Send**. On Android, the gallery lists up to 12 files chosen during the current session. Each Send button targets the paired computer shown above the gallery.

[View Mini Bridge](docs/images/mini.png)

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
| `Bridge-Tauri-Setup-x64-unsigned.exe` | Windows x64 installer for the current user. Back up the profile before upgrading. |

Compare the package with `out/SHA256SUMS` using `Get-FileHash`. When upgrading, quit Bridge and back up your profile and shared folders first. [Read the upgrade and rollback guide](docs/RELEASE-1.1.1.md).

1. **Choose your network.** Bridge starts on this computer only. Select **Use local network and show QR** to follow the preferred private adapter. For a specific address, use **Settings → Network interface**. The change takes effect immediately when idle.
2. **Pair the devices.** If the QR code is not already visible, choose **Connect your first device → Create QR code**. Scan it on the other device or use **Connect manually**. The invitation lasts two minutes. Keep the local browser login code private.
3. **Check the fingerprint.** Compare the device name and certificate fingerprint before you approve the request. New pairs can offer files. Enable other features individually under **Devices → Permissions**.
4. **Send a file.** Drop files on the destination device and select **Accept** on the receiver. Check **Inbox** for the completed files.

If pairing stalls, check Wi-Fi client isolation and access to port `47361/TCP`. Bridge leaves firewall rules unchanged. After an address change, use **Permissions → Update connection**. Bridge verifies the device certificate before saving the new address.

New desktop profiles start in English. In **Settings**, choose Turkish or change **Appearance** to System, Light or Dark.

## Everyday sharing

- **From Explorer** · Turn on **Show Send with Bridge in Explorer** in Windows settings inside Bridge. Right-click one file and choose **Send with Bridge**. On Windows 11, look under **Show more options**. Review the full path and target before sending. Turn this off before moving a portable installation.
- **Incoming files** · Enable desktop requests to accept or decline a file from a temporary Windows popup. Dismissing it leaves the request in Bridge. Select **Preview file** next to a completed incoming file to preview text up to 128 KiB or a PNG or JPEG up to 5 MiB. A modified file fails verification.
- **Transfer speed** · An active transfer shows recent throughput and estimated seconds left once there are enough samples. The estimates pause when progress stops.
- **Live clipboard** · On two Windows desktops, grant **Clipboard** and select **Share new copies for 15 minutes** for the other computer on each side. New text and images replace the other clipboard. Stop from the banner. Never copy passwords during a session. Manual clipboard transfers still work separately.
- **Updates** · Automatic signed downloads are optional on Windows. A build without a release verification key has this setting disabled. [Configure an update channel](docs/UPDATES.md).

## Share and recover files

**Review folder changes.** Under **Sync**, choose a folder and direction, then **Save → Preview**. In **Receive only**, a missing local file appears as **Missing · Restore**. Choose **Apply** to bring it back. Two-way mode asks separately about missing files. Deletion propagation is off by default.

**Resolve a conflict.** When both originals differ, **Keep both** saves a separate copy and leaves the conflict visible. **Use remote version** backs up the local file before replacing it. **Keep local version** leaves the other device in control of its own copy. Review and accept the update there to finish.

**Recover an older version.** Open **Sync → Local recovery** even if you have forgotten the device. When the original name is taken, Bridge restores under a new name. For an untracked backup, inspect the size and digest before choosing a new filename.

![Restoring a previous version after removing a device](docs/images/recovery.png)

**Send a photo and return a PDF.** This is a device test to try after [setting up the iOS client](docs/APPLE.md). Enable **Clipboard** for the phone on Windows. From Photos choose **Share → Bridge → Queue for clipboard delivery**. On Windows choose **Accept**, then **Copy to clipboard**. Wait for **Copied to clipboard** before pressing Ctrl+V. You can retry or **Save as file** if copying fails. To return a PDF, drop it on the phone’s card and accept it with Bridge open on the phone.

Clipboard images are limited to 20 MiB and 36 million pixels. Send the original as a file to preserve a larger image. For links, check the destination domain before choosing **Open**. If the source goes offline you can still copy an available, authorized link.

**Run a presentation.** Grant **Presentation** on the target computer and open a single PowerPoint presentation. Choose **Remote → Presentation** on the other device. Tap the pointer pad to highlight a position in the foreground Windows slide show for 1.25 seconds. **Black out** hides the slide and **Show slide** restores it. Bring the slide show back to the foreground if Bridge rejects a command. Playback, system monitoring and remote input each require separate permission. Windows input is limited to a locally approved Notepad session.

**Presenter view.** On the Windows host, separately allow **Slide previews and speaker notes** for a trusted device. On iOS choose **Remote → Presentation → Presenter view**. Android opens the full-screen controller from **Remote**. On desktop, open **Remote → Presentation → Live preview**. Enable live preview on the controller to poll for the current slide, next slide and speaker notes about every two seconds. These are slide thumbnails. PowerPoint animations and embedded video are not streamed. Custom shows omit the next slide. The timer starts when the controller starts or joins the show. Access to images and private notes requires both permissions. Revoke either grant on the host to block further previews.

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

### Android

Use JDK 21, Android SDK Platform 35 and Build Tools 35.0.0. Run the following from PowerShell.

```powershell
.\scripts\android.ps1
```

Install `out/Bridge-Android-debug.apk` on a test device running Android 10 or newer. Copy the invitation text from the desktop pairing screen or use a QR reader to copy it. Paste it into Bridge and compare the phone fingerprint on the computer before approval. Choose a file, use Android’s Share menu, or select **Check inbox** and **Save as**. The Android preview supports one computer and foreground transfers up to 32 MiB. A disconnect clears the local destination. Also forget the phone on the computer to revoke access.

### macOS and iOS

Use a Mac with Xcode, XcodeGen, an iOS 17 or later simulator, Chromium, Node.js and Rust. The default project can be generated without private signing settings.

```bash
npm ci --no-fund --no-audit
bash scripts/verify.sh --native
```

[Apple setup and Shortcuts](docs/APPLE.md) · [Protocol v1](docs/PROTOCOL.md) · [Security and data retention](docs/SECURITY.md) · [Maintenance log](docs/BRIDGE-1.1.1-STATUS.md) · [Demo guide](docs/DEMO.md)

Bridge is distributed under the [MIT license](LICENSE). See the [dependency notices](docs/THIRD_PARTY.md) and the licenses included with packaged runtimes.
