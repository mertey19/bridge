import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import selfsigned from 'selfsigned'
import { X509Certificate } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { hashBytes } from '../crates/core/guard.mjs'

assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.BRIDGE_RUNNER, 'github-hosted')
const execute = promisify(execFile)
const root = fs.mkdtempSync(path.resolve('.build/android-test-'))
const pc = new BridgePeer(root, 'Test computer')
const credentials = await selfsigned.generate([{ name: 'commonName', value: 'Bridge' }], {
  keyType: 'ec',
  algorithm: 'sha256',
})
pc.keys = {
  key: credentials.private,
  cert: credentials.cert,
  pin: hashBytes(new X509Certificate(credentials.cert).raw),
}
await pc.listen('127.0.0.1', 0)
const outgoing = path.join(root, 'from-desktop.bin')
fs.writeFileSync(outgoing, Buffer.alloc(300007, 63))
let sent
const timer = setInterval(() => {
  const applicant = pc.pending.values().next().value
  if (applicant) pc.approve(applicant.id, true)
  const job = pc.one("SELECT id,pin FROM jobs WHERE dir='in' AND status='pending'")
  if (job && !sent)
    sent = pc.queue(job.pin, outgoing).then((id) => {
      pc.control(job.id, 'accept')
      return id
    })
}, 100)
try {
  const port = 'tcp:' + pc.port
  await execute('adb', ['reverse', port, port])
  const invite = Buffer.from(JSON.stringify(pc.invite())).toString('base64url')
  const { stdout } = await execute(
    'adb',
    [
      'shell',
      'am',
      'instrument',
      '-w',
      '-e',
      'invitation',
      invite,
      'org.bridgelocal.android/.TransferTest',
    ],
    { timeout: 100000 },
  )
  assert.match(stdout, /BridgeTransferPassed/)
  assert.equal(pc.job(await sent).status, 'done')
  assert.ok(
    fs.readFileSync(path.join(pc.inbox, 'from-android.bin')).equals(Buffer.alloc(300007, 41)),
  )
  console.log('Android Keystore pairing, two multi-chunk transfers and delivery receipt passed.')
} finally {
  clearInterval(timer)
  pc.close()
}
