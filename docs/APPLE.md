# Bridge on iPhone and iPad

**Verification status** · The Apple job builds the app and Share extension and runs XCTest on an iPhone simulator. Physical devices, signing and camera access require separate checks. BridgeKit is a dynamic Swift package shared by the application and tests.

For a temporary Safari session without Xcode, follow [Connect an iPhone with Safari](../README.md#connect-an-iphone-with-safari). The instructions below cover the native app and its Share extension.

## Generate the project and run tests

Use Xcode, XcodeGen, Python 3 and an installed iPhone simulator for iOS 17 or later. Swift Package Manager needs access to swift-certificates, swift-asn1 and swift-crypto for the first resolution. Review the resolved versions.

```bash
bash scripts/apple.sh
```

The script generates an isolated project from the sample signing override, checks bundle IDs and shared groups, then generates the working project. A clean checkout uses `project.yml` with no signing file. Existing local settings are applied last through `project-signed.yml`. The Bridge scheme builds the app, embedded extension, package and test bundle. The script runs `xcodebuild test` and checks the test names, count and outcomes in the resulting `.xcresult`. It requires an Xcode version that includes `xcresulttool get test-results tests`.

For a device build, preserve your local settings and use your own team and unique prefix.

```bash
cd apps/apple
test -e Signing.yml || cp Signing.example.yml Signing.yml
# Edit DEVELOPMENT_TEAM and BRIDGE_PREFIX in the local Signing.yml.
xcodegen generate --spec project-signed.yml
xcodebuild -list -project Bridge.xcodeproj
open Bridge.xcodeproj
```

Check **Signing & Capabilities** in both targets. Keep real team identifiers, profiles and signing files out of source control.

| Setting | Expected value |
| --- | --- |
| App | `$(BRIDGE_PREFIX)` |
| Share extension | `$(BRIDGE_PREFIX).share` |
| Tests | `$(BRIDGE_PREFIX).tests` |
| Shared App Group | `group.$(BRIDGE_PREFIX)` |
| Shared Keychain group | `$(AppIdentifierPrefix)$(BRIDGE_PREFIX).shared` |

## Pair and reconnect

Start the desktop on its private IPv4 address. Open the main app, allow Local Network access and scan the invitation under **Devices** or paste it manually. Check the fingerprint on both ends. Camera access is used for QR codes, photos and scans. If denied, try manual pairing and the system photo picker. Review permissions under **Settings → Privacy & Security**.

The extension uses the shared identity and previously granted access. Bonjour looks for `_bridge-local._tcp`. After a network change, use **Retry now**. If multicast is blocked, select the existing device, scan or paste a fresh invitation and choose **Update connection**. Review and approve the request on the desktop. Check that the device and grants are preserved. A different identity must be rejected.

## Share a photo and receive a PDF

1. On Windows enable **Devices → Permissions → Clipboard** for the phone. Leave it off for the initial rejection test.
2. In Photos or Files choose **Share → More → BridgeShare**. Choose the file or clipboard queue, verify the last destination and tap **Send**. If the extension cannot finish in its 16-second window, open Bridge and resume the same job on the original target.
3. Accept on Windows and choose **Copy to clipboard**. Check the copy result before pasting into a temporary Paint or Word document. Compare orientation, transparency, dimensions and readable text. Test a portrait HEIC, a transparent PNG and an oversized image. Try resize, send original and cancel separately. Original files may contain location metadata.
4. Return a test PDF to the phone while Bridge is open. Accept, open in a separate reader and compare the digests at both ends.

After a confirmed decline or cancellation, **Send again** creates a new offer. A disconnect or timeout keeps the same ID. Interrupt a transfer after 256 KiB, then separately lose the final acknowledgement. Expect one output and one digest in each case. XCTest uses controlled transport responses to exercise the upload code. Actual memory pressure, network changes, suspension and extension lifetime still require a physical device.

## Folders

Enable **Folders** on the desktop and save a source directory. On the phone open **Send → Import from folder**. Choose a destination and review the preview on entry and on returning to the foreground. Before approval, existing files must remain unchanged. Different content with the same name should receive a separate filename.

The app stores a security-scoped bookmark, coordinates file access with NSFileCoordinator and releases access after use. Removing access must invalidate the bookmark. For an outgoing proposal, enable both **Files** and **Folders** and select **Two-way** on the computer. Approve each mobile file separately. On Windows, **Accept** delivers to Inbox and **Copy to folder** requires the original active share. Older endpoints offer receive-only import.

**Check for changes in the background** starts disabled. If enabled, iOS may schedule a short request for a change token. Refresh the preview in the foreground before copying. Delivery and scheduling have no background guarantee.

## Web sharing and Shortcuts

These optional endpoints require a DNS name resolving to your private address and an unexpired certificate chain already trusted by the receiving device. Stop on any browser certificate warning. Use native pairing if you cannot establish trust. The example uses placeholders.

```powershell
$env:BRIDGE_WEB_HOST='bridge.example.org'
$env:BRIDGE_WEB_CERT='C:\certs\fullchain.pem'
$env:BRIDGE_WEB_KEY='C:\certs\private.pem'
$env:BRIDGE_WEB_TRUSTED='yes'
npm.cmd start -- 192.168.1.25
```

Set `BRIDGE_WEB_TRUSTED` only after verifying trust. The server checks dates and the hostname. It cannot inspect Safari’s trust store. Visit `https://bridge.example.org:47362/` and enter the code from **Settings → Web**. For a download, use **Web** on the delivered item. Grants are single-use, scoped to one action and valid for two minutes. The web upload limit is 32 MiB.

1. Create a shortcut and enable **Show in Share Sheet** for images, files, text and URLs.
2. Take the first item and check its type. Convert text and URLs to a file named `Bridge.txt`, convert images to JPEG or retain the file. Store the result as Content.
3. Generate a code with **Settings → Shortcut**. Use **Ask for Input** to collect it. Keep the code out of logs, permanent actions and URLs.
4. In **Get Contents of URL**, use POST, File and the Content variable. Set the headers below with a URL-encoded filename.
5. Read the `saved` field from the response. Show success only for `true`. Revoke or replace the code to cancel it. A shortcut code grants no download, monitoring or input permission.

```http
POST /upload HTTP/1.1
Host: bridge.example.org:47362
Authorization: Bearer <one-time-code>
X-Name: Lab%206.pdf
Content-Type: application/octet-stream
Content-Length: <byte-count>

<file bytes>
```

A temporary test CA was used on Windows. Safari and the Shortcuts app remain untested.

## Device checklist

- Check English and Turkish in the app and extension. Test VoiceOver, split-screen iPad, portrait, landscape, the wide device list and the compact destination menu. Switch devices during polling and check for stale requests.
- Exercise single and multipage scans, rotation, large images, file providers and storage errors. Verify background checks after revocation.
- Test PowerPoint navigation, timing, haptics, blackout and focus rejection. Grant Media separately and refresh the player before sending a command.
- Use only an isolated test session for Notepad. Approve locally, test pointer motion, two-finger scrolling and right-click, then check focus loss, backgrounding, lock and emergency stop.
- On macOS verify Accessibility permission and the selected TextEdit target with an empty document. Check insertion, selection protection, focus loss, revocation and lock. The helper has no pointer support. Test Keynote start, next, previous and stop separately. Keynote blackout is unavailable.
