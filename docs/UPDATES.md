# Windows update channel

An ordinary build has no verification key and makes no update requests. To enable the channel, set `BRIDGE_UPDATE_PUBLIC_KEY` to the path of the release owner's Ed25519 public key in PEM SubjectPublicKeyInfo format before building the Windows application. Only the public key is packaged. Keep private keys outside the repository and build environment.

For a stable release, make sure the application version and the signed version match. After building the installer and running `node scripts/release.mjs`, copy the installer to the signing machine. Set `BRIDGE_UPDATE_PRIVATE_KEY` there to the private PEM file path. Run `node scripts/sign-update.mjs 1.2.0` with the actual release number. It signs the exact UTF-8 bytes of the manifest. It never publishes a release.

The latest stable GitHub release for `mertey19/bridge` must supply three matching assets.

- `Bridge-Tauri-Setup-x64-unsigned.exe`
- `bridge-windows.json` with the version, size and SHA-256 digest
- `bridge-windows.sig` with the raw 64-byte signature

Opting in checks GitHub at startup and every 12 hours. Bridge verifies the signature before downloading a newer installer, then checks its size and digest. Installation requires **Quit and install update** and another digest check. A manifest signature is separate from a Windows Authenticode signature. Test the complete upgrade in a disposable account before publishing.
