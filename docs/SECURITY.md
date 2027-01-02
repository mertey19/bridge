# Security and data retention

This preview is intended for private networks and test content. A production security review and physical-device checks are outstanding.

## Temporary Safari sessions

The iPhone tab opens a separate listener on the selected IPv4 address and TCP port 47363. It checks the connecting subnet, Host and Origin. A phone gets a dedicated set of file and playback actions. It cannot call the desktop API. A 128-bit random invitation travels in the URL fragment. The browser removes it from the visible URL and receives a fresh session key in the first encrypted response. Both sides use TweetNaCl secretbox with a fresh random nonce per frame. Direction, increasing request numbers, operation and binary data are authenticated together. The server consumes the invitation once. Windows approval of the matching six-digit display code is required before any sharing.

By default, local HTTP delivers the initial web page and scripts. This assumes a trusted network. **An active attacker who modifies the page can access the invitation, session keys and shared content.** The six digits do not authenticate a modified web page. Use the [trusted HTTPS configuration](APPLE.md#web-sharing-and-shortcuts) for authenticated delivery. If configured, the QR uses that HTTPS hostname on port 47363. A certificate error must be resolved before use. The original HTTPS single-use gateway on 47362 remains separate.

Desktop approval enables file and text sharing. Allow PowerPoint and media individually. Presentation previews, speaker notes, arbitrary input, commands, device discovery and permanent pairing are outside this browser session. A phone upload is staged in the profile's private directory until you save or reject it. Disconnecting, turning off file sharing, expiry or normal shutdown discards pending transfers. A crash may leave a staging file. Saved items stay in Inbox. Removing an offer cannot revoke a copy already delivered to the browser. Do not share screenshots of active QR codes or invitation strings.

## Identity and transport

Each desktop profile creates an EC certificate. Windows protects its private key with DPAPI for the current user. The macOS implementation uses Keychain through `security`. The iOS app and extension share a Keychain group. Rotation is manual. If you lose an identity, remove the pairing at both ends and pair again.

Native peers use TLS 1.3. Bridge checks the SHA-256 fingerprint of the leaf certificate. The Node client checks the server pin and validity period before sending HTTP data. The server requests a client certificate and authorizes requests using the certificate on the connection. A display name or a discovery announcement conveys no permission.

A native app pairing QR contains a random 256-bit token. It expires after 120 seconds and is reserved on the first valid request. Compare both fingerprints before approving. A rejected or expired attempt needs a new invitation.

The default listener uses `127.0.0.1`. A user can select a private or link-local IPv4 address. There is no public address mode, port forwarding or IPv6 support. Bonjour can advertise a short identifier and address. A new endpoint must pass a pinned TLS exchange with the known identity. A forgotten peer cannot regain permission through discovery. The phone initiates connections and has no listening port.

## Device permissions

| Grant | Access and limits |
| --- | --- |
| Files | Offer a file and complete an accepted transfer. Automatic acceptance is off by default and limited to a selected device and the displayed inbox. Bridge never runs received files. |
| Clipboard | Transfer UTF-8 text or a PNG. Manual transfers require a local copy action. Two Windows desktops can also opt into a timed live session described below. |
| Links | Review the domain and URL of an HTTP or HTTPS link. Opening requires current access to the source. An authorized local copy can remain available offline. |
| Folders | List and read eligible files and subfolders of a chosen share without another prompt. Choose a dedicated folder. Applying changes requires a local review. |
| Media | Control playback, tracks, position and volume. Windows checks the selected player and rejects stale targets. |
| Presentation | Control an active presentation. The Windows adapter checks for a single PowerPoint process and matching foreground window and uses COM. |
| Monitoring | Read CPU, memory, disk and supported Windows GPU Engine measurements on request. Each direction is granted independently. Temperature is unavailable. |
| Remote input | Each session requires local approval. The visible Windows helper targets foreground Notepad only. Ctrl+Alt+F12 stops it. Loss of heartbeat for roughly 3.2 seconds or 60 seconds of inactivity ends a session. |

The experimental Mac helper requires Accessibility approval. It attempts text insertion only in foreground TextEdit with no selected text. Lock, focus and shutdown behavior still need a Mac. Windows input is subject to integrity restrictions. Elevated targets are unsupported. Do not use sensitive sessions for testing.

Permissions belong to individual peers. Revocation cancels affected pending work and closes tracked connections. It cannot undo work already sent to the operating system. **Forget device** removes the local pairing. Remove the other endpoint's record separately. Delivered files remain on disk.

## Optional desktop integrations

Live clipboard sessions last 15 minutes and target a single paired computer. Each side must grant Clipboard and start a session. Only new changes are considered. Bridge ignores recognized exclusion markers, but some apps copy secrets as ordinary text. Stop sharing before copying sensitive material. The receiving clipboard can replace existing content. Live packets bypass transfer history. Clipboard managers and operating systems may retain them.

Explorer registration uses the current user’s file context menu. A pending selection records the local path in the Bridge profile until it is sent or dismissed. File notifications can show a sender and filename on the desktop. Both settings start disabled.

Update checks contact GitHub only when configured and enabled. See [signed updates](UPDATES.md) for the download and installation flow.

## Local storage

- Windows uses `%LOCALAPPDATA%\BridgeLocal` and macOS uses `~/Library/Application Support/BridgeLocal`. `identity.json` refers to the protected key. `bridge.sqlite` holds names, paths, digests, grants and resume offsets. The database and files have no additional application-level encryption.
- `Inbox` holds verified deliveries. `Private` contains staging copies and temporary clipboard or link content. Pending jobs can survive restart. Successful use, cancellation or revocation clears associated temporary content. Unused completed private deliveries expire on restart. Names and digests can remain in history. A crash before a job is recorded can leave a staging file behind.
- Clipboard payloads have a 20 MiB limit. PNG images also have a 36 million pixel limit. Bridge checks access and content before use, prevents concurrent actions on one item and permits retry after a failed copy.
- Publishing requires same-volume hard links. A name collision creates a numbered filename. Path checks reject links and Windows junctions. Protection against every reparse type and hostile local path races is unverified.
- Sync can leave local versions in `.bridge-undo`. The watcher and periodic comparisons report changes. Propagating deletions is off by default. When enabled, verified unchanged files move into recovery after explicit review. Removing a share ends access. Local recovery records retain folder and file identity and content digests. Recovery leaves network access disabled.
- The first 1.0 upgrade creates a consistent `before-1.1.sqlite` database backup. It can contain old grants. Restore only into an isolated copy and review permissions. See [rollback](RELEASE-1.1.1.md).
- On iOS, peer preferences live in UserDefaults. The App Group holds the queue and selected destination. Received files go to per-job directories in Documents. An exclusive lease coordinates app and extension uploads. Optional background checks request a folder change token and leave copying to the user.

## Local UI and web access

The browser UI listens on a separate random loopback port. It checks Host and POST Origin and requires a single-use login code and tab session token. Closing the tab leaves the service running. Use a trusted browser profile.

Tauri starts the bundled Node service. A private pipe passes the session credential to Rust. The local window has a limited command set. Native adapters accept defined operations only. Local software running as the current user and writable packages are inside the trust boundary.

The original Web and Shortcuts gateway requires trusted HTTPS on port 47362. Its browser sessions use Secure, HttpOnly, SameSite=Strict cookies and a CSRF value. Shortcuts use a single-use upload grant. Bridge does not change system certificate trust, firewall rules or privilege levels.
