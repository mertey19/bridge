import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { PassThrough } from 'node:stream'
import { randomUUID, generateKeyPairSync, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { workspace } from './support.mjs'
import { BridgePeer, preferredAddress } from '../crates/transport/peer.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { previewFile } from '../crates/core/preview.mjs'
import { fetchUpdate, isNewerRelease } from '../crates/platform/updates.mjs'
import { explorerQueue, startClipboard } from '../crates/platform/windows.mjs'
import { handleRemoteCommand } from '../crates/platform/controller.mjs'

async function pair(context) {
  let cleanup
  const root = workspace({ after: (fn) => (cleanup = fn) })
  const sender = await new BridgePeer(path.join(root, 'left'), 'PC').open()
  const receiver = await new BridgePeer(path.join(root, 'right'), 'Tablet').open()
  context.after(() => {
    sender.close()
    receiver.close()
    cleanup()
  })
  sender.addPeer(receiver.invite())
  receiver.addPeer(sender.invite())
  return { sender, receiver, root, pin: sender.keys.pin }
}

test('Automatic binding prefers private Wi-Fi and falls back to this computer', () => {
  const options = {
    VPN: [{ address: '10.0.0.1' }],
    ethernet: [{ address: '10.0.1.1' }],
    'Wi-Fi': [{ address: '192.168.0.9' }],
  }
  assert.equal(preferredAddress(options), '192.168.0.9')
  assert.equal(
    preferredAddress({
      docker: options.ethernet,
      en0: [{ address: '169.254.4.3' }, { address: '8.8.8.8' }],
    }),
    '127.0.0.1',
  )
})

test('Rebinding retires the previous invitation and keeps the certificate', async (context) => {
  const { sender, pin } = await pair(context)
  const old = sender.port
  await sender.listen('127.0.0.1', 0)
  assert.notEqual(sender.port, old)
  assert.equal(sender.invitation, null)
  assert.equal(sender.keys.pin, pin)
  await assert.rejects(sender.listen('8.8.8.8', 0), /INVALID/)
})

test('File previews require a completed verified transfer and current permission', async (context) => {
  const { receiver, pin } = await pair(context)
  const bytes = Buffer.from('<script>ignored</script>')
  const id = randomUUID()
  receiver.incoming(pin, {
    id,
    name: 'notes.txt',
    kind: 'file',
    size: bytes.length,
    sha: hashBytes(bytes),
  })
  assert.throws(() => previewFile(receiver, id), /UNAVAILABLE/)
  receiver.control(id, 'accept')
  const job = await receiver.receive(pin, id, 0, bytes)
  assert.deepEqual(previewFile(receiver, id), { text: bytes.toString() })
  fs.writeFileSync(job.file, Buffer.alloc(bytes.length))
  assert.throws(() => previewFile(receiver, id), /INTEGRITY/)
  receiver.permissions(pin, [])
  assert.throws(() => previewFile(receiver, id), /DENIED/)
})

test('PNG previews use verified bytes and reject malformed data', async (context) => {
  const { receiver, pin } = await pair(context)
  const bytes = fs.readFileSync('apps/desktop/src-tauri/icons/icon.png')
  for (const data of [bytes, Buffer.from('not a png')]) {
    const id = randomUUID()
    receiver.incoming(pin, {
      id,
      name: 'test.png',
      kind: 'file',
      size: data.length,
      sha: hashBytes(data),
    })
    receiver.control(id, 'accept')
    await receiver.receive(pin, id, 0, data)
    if (data === bytes)
      assert.equal(
        previewFile(receiver, id).image,
        'data:image/png;base64,' + bytes.toString('base64'),
      )
    else assert.throws(() => previewFile(receiver, id), /INVALID/)
  }
})

test(
  'Copying requires two active sessions and rejects expired sessions on the wire',
  { timeout: 15000 },
  async (context) => {
    const { sender, receiver, pin } = await pair(context)
    const target = receiver.keys.pin
    const worker = () =>
      Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        kill() {
          this.stdout.end()
          this.stdin.end()
        },
      })
    const left = worker(),
      right = worker()
    assert.throws(() => startClipboard(sender, target, () => left), /DENIED/)
    sender.permissions(target, ['clipboard'])
    receiver.permissions(pin, ['clipboard'])
    startClipboard(sender, target, () => left)
    assert.equal((await sender.call(target, 'hello')).clipboardSession, undefined)
    const session = startClipboard(receiver, pin, () => right)
    const packet = Buffer.from('\0Local copy')
    const written = once(right.stdin, 'data')
    left.stdout.write('copy ' + packet.toString('base64') + '\n')
    const [copy] = await written
    assert.deepEqual(Buffer.from(copy.toString().trim(), 'base64'), packet)
    right.stdout.write('ok\n')
    const endpoint = 'clipboardSync/' + session.token
    await assert.rejects(sender.call(target, endpoint, Buffer.from([3, 1])), /INVALID/)
    receiver.permissions(pin, [])
    assert.equal(receiver.liveClipboard, null)
    await assert.rejects(sender.call(target, endpoint, packet), /DENIED/)
    assert.equal(receiver.state().jobs.length, 0)
  },
)

test('Explorer selection needs confirmation and leaves the source intact', async (context) => {
  const dir = workspace(context)
  fs.mkdirSync(path.join(dir, 'Selections'))
  const id = randomUUID()
  const marker = path.join(dir, 'Selections', id + '.selection')
  const queue = explorerQueue(dir)
  fs.writeFileSync(marker, '\\\\server\\share\\example.txt')
  assert.equal(queue.peek(), undefined)
  const file = 'C:\\Example\\notes.txt'
  fs.writeFileSync(marker, file)
  assert.deepEqual(queue.peek(), { id, file })
  await assert.rejects(queue.decide(null, randomUUID(), null, false), /EXPIRED/)
  await queue.decide(null, id, null, false)
  assert.equal(queue.peek(), undefined)
})

test('Presentation commands validate coordinates before starting a helper', async (context) => {
  const { receiver, pin } = await pair(context)
  const command = { id: randomUUID(), at: Date.now(), op: 'laser', x: -1, y: 100 }
  await assert.rejects(handleRemoteCommand(receiver, pin, 'presentation', command), /DENIED/)
  receiver.permissions(pin, ['presentation'])
  await assert.rejects(handleRemoteCommand(receiver, pin, 'presentation', command), /INVALID/)
})

test('Slide previews require both permissions, including after revocation', async (context) => {
  const { receiver, pin } = await pair(context)
  for (const permissions of [['presentation'], ['presenter'], []]) {
    receiver.permissions(pin, ['presentation', 'presenter'])
    receiver.permissions(pin, permissions)
    const request = { id: randomUUID(), at: Date.now(), op: 'preview' }
    await assert.rejects(handleRemoteCommand(receiver, pin, 'presentation', request), /DENIED/)
  }
})

test('Rolling throughput uses monotonic offsets and expires on completion', () => {
  const peer = { samples: new Map() }
  const job = { id: randomUUID(), status: 'receiving', offset: 0 }
  const read = BridgePeer.prototype.sampleSpeed.bind(peer, job)
  read(0)
  job.offset = 1024
  read(1000)
  job.offset = 1536
  read(2000)
  assert.deepEqual(job.rates, [1024, 512])
  assert.equal(job.speed, 768)
  job.status = 'done'
  read(3000)
  assert.equal(peer.samples.size, 0)
})

test('Update channel checks the signature and size before trusting an installer', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const config = {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    version: '1.1.1-alpha.1',
  }
  assert.equal(isNewerRelease('1.1.1', config.version), true)
  assert.equal(isNewerRelease('1.0.10', config.version), false)
  const bytes = Buffer.from('test installer')
  const manifest = Buffer.from(
    JSON.stringify({ version: '1.2.0', size: bytes.length, sha256: hashBytes(bytes) }),
  )
  const signature = sign(null, manifest, privateKey)
  let installer = bytes
  const request = async (url) => {
    const payload = url.endsWith('.sig') ? signature : url.endsWith('.json') ? manifest : installer
    return {
      url,
      ok: true,
      body: [payload],
      headers: new Headers({ 'content-length': String(payload.length) }),
    }
  }
  const fetch = () => fetchUpdate(config, new AbortController().signal, request)
  assert.deepEqual((await fetch()).bytes, bytes)
  installer = Buffer.alloc(bytes.length)
  await assert.rejects(fetch(), /INTEGRITY/)
  signature[3] ^= 1
  await assert.rejects(fetch(), /IDENTITY/)
})
