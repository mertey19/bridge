# Bridge protocol v1

[Wire constants](../protocol/v1.json) · [Shared Unicode fixture](../protocol/offer.json) · [Desktop transport](../crates/transport) · [BridgeKit](../apps/apple/BridgeKit)

The browser and Tauri clients use the same Node.js service. The Rust shell sends local commands over a separate authenticated loopback connection.

## Native transport

Native peers use TLS 1.3 with client and server certificates, by default on TCP port 47361 on the selected IPv4 interface. Authorization uses the identity on the socket. Control messages are UTF-8 JSON with `v=1`, limited to 16 KiB. Operations use POST under `/v1/`. Job IDs are UUID v4 strings, times are Unix milliseconds and digests are lowercase hexadecimal SHA-256.

The base block is 262,144 bytes. A receiver advertising batch support in the offer response allows up to 4,194,304 bytes per upload request. The maximum file size is 16 GiB. Jobs span short requests and store the acknowledged offset. Input sessions carry their own token. A desktop considers a peer offline after 10.5 seconds without a fresh observation.

| Path | Request and response |
| --- | --- |
| `pair` | Verify the invitation pin, then send `token`, `name` and a listening `port` where available. Local approval is required. |
| `hello` | Name, permissions, chunk limit and an optional `folderChange` token. The optional `clipboard` capability describes limits. |
| `offer` | Send `id`, `name`, `kind`, `size` and `sha`. Receive the status and durable `offset`. Repeating an identical offer resumes the existing job. |
| `folderOffer` | Add `share` and `relative` to the offer. The receiver requires two-way sharing, Files and Folders. Every proposal requires review. |
| `chunk/{id}/{offset}` | Raw bytes. Reject unexpected offsets. Send a single empty block for a zero-length file. |
| `cancel/{id}`, `decline/{id}` | Cancel an active job or decline an offer on the phone. |
| `poll` | List pending offers for the authenticated mobile peer. |
| `read/{id}` | Request a binary block using a JSON offset. |
| `receipt/{id}` | The receiver reports `size` and `sha` after saving. The sender depends on an accurate report. |
| `manifest`, `block` | List authorized paths and digests, then read blocks by `share` and relative path. Limits are 256 files, 16 components and 512 UTF-8 bytes per path. |
| `media`, `presentation` | Send `id`, `at` and `op`. Optional `player` binds a command to a known target. Presentation results may include `name`, `slide`, `running` and `black`. Unknown positions remain null. |
| `input` | The approved request ID becomes the session. Each command has a fresh `id`, `at`, `op` and optional coordinates or text. Targets returning `textOnly` accept insertion, heartbeat and stop. |
| `monitor` | Return sample time, sources, CPU, RAM, disk and Windows GPU engine data if available. Missing values are null. |

## Offer lifecycle

```json
{"v":1,"id":"ae4185cd-7098-4965-ad35-b2566a9f2ef2","kind":"file","name":"Lab report.pdf","size":0,"sha":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}
```

An offer starts as `pending`. Acceptance moves it to `receiving`. Finalization goes through `verifying` and `publishing` before `done`. The receiver can pause, decline or cancel. Reusing the same ID for different content is invalid. Interactive commands have a three-second clock tolerance and a short-lived replay cache. They are never automatically replayed.

- A timeout or a lost receipt retains the original ID, destination and digest. Repeat `offer` to obtain the saved offset. A confirmed `denied` or `cancelled` result is terminal. Explicit **Send again** creates a new ID. The iOS app and extension exclude `.ready`, `.bridge-job` and `.bridge-lock` from payloads.
- A legacy peer without clipboard capabilities is subject to the 20 MiB and 36 million pixel ceilings. Delivery and local clipboard access are separate. Reviewing a link leaves the content available. Opening requires current source access.
- A Bonjour result for `_bridge-local._tcp` is a candidate. Verify the stored fingerprint and authenticated `hello` before changing an endpoint. Late replies from an invalidated pairing cannot restore access.

## Optional desktop commands

During a timed session, `hello` exposes a `clipboardSession` UUID only to the selected peer. A sender must check the Clipboard grant and request the current UUID. Post raw bytes to `/v1/clipboardSync/<uuid>`. The first byte is 0 for UTF-8 text (up to 256 KiB) or 1 for PNG (up to 4 MiB). The receiver checks the session, certificate and grant again before writing. A successful reply includes `received: true`. Do not retry missed copies.

The `presentation` command supports `op: "laser"` with integer coordinates `x` and `y` between 0 and 1000 relative to the slide show display. It uses the same timestamp, replay checks and presentation grant as slide controls. Only the foreground PowerPoint slide show can display the transient dot.

## Folder compatibility

A current manifest includes `complete`, `count` and `digest`. The digest covers the UTF-8 serialization produced by `JSON.stringify` on the ordered files array with fields `name`, `size`, `sha`. Check completeness, count and digest. Legacy peers may omit all three fields. An incomplete response can never authorize deletion. `canPropose` advertises folder offers.

Preview approval is single-use. Recheck the share, file identities, paths and current contents before applying. An incoming proposal goes to Inbox. Copying into the share requires a second confirmation and the same active share. A separately preserved conflict copy does not establish a common original. Local restoration works independently of network permissions.

## Errors

| Code | Meaning |
| --- | --- |
| VERSION | Unsupported route or version |
| IDENTITY | Certificate identity check failed |
| INVITE, EXPIRED | Invalid, used or expired invitation or operation |
| DENIED | Unapproved peer, operation, session or grant |
| INVALID, TOO_LARGE | Invalid message or size |
| BUSY | Concurrency or queue limit reached |
| INTEGRITY, OFFSET | Size, digest or resume position mismatch |
| SPACE | Insufficient storage |
| CANCELLED, CONFLICT | Cancellation or stale state |
| FOCUS | Slide show lost focus |
| NO_TARGET | No suitable presentation or player |
| UNSUPPORTED | Action unavailable on this target |
| OFFLINE, UNAVAILABLE | Connection or platform service unavailable |

A structured error can be `{"v":1,"error":"DENIED"}`. Check the job status and receipt before reporting delivery. [Safari and Shortcuts](APPLE.md) use separate authentication on port 47362.
## PowerPoint presenter view

The Windows host accepts `op: "preview"` on the existing `presentation` route. The peer requires both `presentation` and `presenter` before and after the helper runs. Granting control alone does not allow reading slide contents. The foreground and replay checks apply to previews too.

A successful response carries the presentation status, aspect ratio, current and optional next JPEG as base64 in `image` and `next`, and the current notes body in `notes`. Each JPEG is capped at 79,000 bytes. The helper limits notes to 2,048 UTF-16 code units plus an optional ellipsis and removes the temporary export after reading it. The normal 256 KiB response limit applies.
