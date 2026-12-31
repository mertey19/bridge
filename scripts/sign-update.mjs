import fs from 'node:fs'
import { createPrivateKey, sign } from 'node:crypto'
import { hashFile, check } from '../crates/core/guard.mjs'
import { installerName, newer } from '../crates/platform/updates.mjs'

const version = process.argv[2]
check(typeof version === 'string' && newer(version, '0.0.0'))
const key = createPrivateKey(fs.readFileSync(process.env.BRIDGE_UPDATE_PRIVATE_KEY))
check(key.asymmetricKeyType === 'ed25519', 'IDENTITY')
const file = 'out/' + installerName
const manifest = Buffer.from(
  JSON.stringify({ version, size: fs.statSync(file).size, sha256: await hashFile(file) }),
)
fs.writeFileSync('out/bridge-windows.sig', sign(null, manifest, key))
fs.writeFileSync('out/bridge-windows.json', manifest)
