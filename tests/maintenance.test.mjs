import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { requestPeer } from '../crates/transport/tls.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { recoveryList, restoreBackup } from '../crates/core/recovery.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function setupSyncPair(context, mode = 'both') {
  let cleanup
  const root = workspace({
    after: (cleanupWorkspace) => {
      cleanup = cleanupWorkspace
    },
  })
  const profiles = [0, 1].map((peerIndex) => path.join(root, 'user' + peerIndex))
  const peers = []
  const folders = [0, 1].map((peerIndex) => path.join(root, 'sync' + peerIndex))
  const files = folders.map((folder) => path.join(folder, 'Ders.txt'))
  context.after(() => {
    for (const peer of peers) if (peer && !peer.closed) peer.close()
    cleanup()
  })
  async function boot(peerIndex) {
    peers[peerIndex] = await new BridgePeer(profiles[peerIndex], 'Office').open()
  }
  for (const peerIndex of [0, 1]) {
    fs.mkdirSync(folders[peerIndex])
    await boot(peerIndex)
  }
  const pins = peers.map((peer) => peer.keys.pin)
  const run = (peerIndex, operation, extra = {}) =>
    manageShare(peers[peerIndex], {
      pin: pins[1 - peerIndex],
      folder: folders[peerIndex],
      op: operation,
      mode: peerIndex === 0 && mode === 'receive' ? 'source' : mode,
      ...extra,
    })
  const apply = async (peerIndex, extra) => {
    const preview = await run(peerIndex, 'preview')
    await run(peerIndex, 'apply', extra)
    return preview.items
  }
  for (const peerIndex of [0, 1]) {
    const pin = pins[1 - peerIndex]
    peers[peerIndex].addPeer(peers[1 - peerIndex].invite())
    peers[peerIndex].permissions(pin, ['file', 'folder'])
    await run(peerIndex, 'select')
  }
  fs.writeFileSync(files[0], 'v1')
  await apply(1)
  if (mode === 'both') await apply(0)
  return { root, boot, pins, peers, folders, files, run, apply }
}

test('B11-01 reject, stale source, concurrent destination and three empty passes', async (context) => {
  const { peers, files, run, apply } = await setupSyncPair(context, 'receive')
  fs.unlinkSync(files[1])
  assert.deepEqual((await run(1, 'preview')).items, ['⤴ Ders.txt'])
  await run(1, 'reject')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  assert.ok(!fs.existsSync(files[1]))
  await run(1, 'preview')
  fs.writeFileSync(files[0], 'v2')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  await run(1, 'preview')
  fs.writeFileSync(files[1], 'work in progress')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  assert.equal(fs.readFileSync(files[1], 'utf8'), 'work in progress')
  fs.unlinkSync(files[1])
  await apply(1)
  let blocks = 0
  const call = peers[1].call.bind(peers[1])
  peers[1].call = (...args) => {
    if (args[1] === 'block') blocks++
    return call(...args)
  }
  for (let syncPass = 0; syncPass < 3; syncPass++) assert.deepEqual(await apply(1), ['✓'])
  assert.equal(blocks, 0)
  for (const file of files) assert.equal(fs.readFileSync(file, 'utf8'), 'v2')
})

for (const scenario of ['permission', 'folder', 'forget', 'offline']) {
  test(
    'B11-02 offline restore after ' + scenario + ' keeps original, third version and access state',
    async (context) => {
      const { root, peers, pins, folders, files, boot, run, apply } = await setupSyncPair(
        context,
        'receive',
      )
      fs.writeFileSync(files[0], 'v2')
      await apply(1)
      const pin = pins[0]
      if (scenario === 'permission') {
        peers[1].permissions(pin, ['file'])
        peers[1].permissions(pin, ['file', 'folder'])
        await run(1, 'select')
      }
      if (scenario === 'folder') {
        const folder = path.join(root, 'other')
        fs.mkdirSync(folder)
        await run(1, 'select', { folder })
        await run(1, 'select')
      }
      if (scenario === 'forget') peers[1].forget(pin)
      if (scenario === 'offline') peers[1].permissions(pin, ['file'])
      peers[0].close()
      peers[1].close()
      await boot(1)
      const receiver = peers[1],
        destinationDir = folders[1]
      receiver.call = () => assert.fail('No network during local recovery')
      fs.writeFileSync(path.join(destinationDir, 'Ders (1).txt'), 'third')
      const [{ id }] = recoveryList(receiver)
      assert.throws(() => restoreBackup(receiver, { id, folder: root }))
      assert.equal(recoveryList(receiver).length, 1)
      restoreBackup(receiver, { id })
      assert.equal(fs.readFileSync(files[1], 'utf8'), 'v2')
      assert.equal(fs.readFileSync(path.join(destinationDir, 'Ders (1).txt'), 'utf8'), 'third')
      assert.equal(fs.readFileSync(path.join(destinationDir, 'Ders (2).txt'), 'utf8'), 'v1')
      assert.equal(recoveryList(receiver).length, 0)
      if (scenario === 'forget') assert.throws(() => receiver.peer(pin), /DENIED/)
      if (scenario === 'offline') assert.deepEqual(receiver.peer(pin).permissions, ['file'])
    },
  )
}

for (const first of [0, 1]) {
  test(
    'B11-07 preserve a visible conflict through restart and resolve in order ' + first,
    async (context) => {
      const { peers, pins, folders, files, boot, run, apply } = await setupSyncPair(context)
      const read = () => files.map((file) => fs.readFileSync(file, 'utf8'))
      const order = [first, 1 - first]
      fs.writeFileSync(files[0], 'A')
      fs.writeFileSync(files[1], 'B')
      for (const peerIndex of order) assert.deepEqual(await apply(peerIndex), ['≠ Ders.txt'])
      const preserved = folders.map((folder) => fs.readdirSync(folder))
      for (const peerIndex of order) {
        peers[peerIndex].close()
        await boot(peerIndex)
      }
      for (const peerIndex of order)
        await peers[peerIndex].refreshAddress(pins[1 - peerIndex], peers[1 - peerIndex].invite())
      for (let syncPass = 0; syncPass < 3; syncPass++) {
        for (const peerIndex of order) {
          assert.deepEqual(await apply(peerIndex), ['≠ Ders.txt'])
          assert.deepEqual(fs.readdirSync(folders[peerIndex]), preserved[peerIndex])
          assert.equal(
            fs.readFileSync(path.join(folders[peerIndex], 'Ders (1).txt'), 'utf8'),
            ['B', 'A'][peerIndex],
          )
        }
        assert.deepEqual(read(), ['A', 'B'])
      }
      await apply(first, { decisions: { 'Ders.txt': 'local' } })
      assert.deepEqual(read(), ['A', 'B'])
      assert.deepEqual((await run(first, 'preview')).items, ['≠ Ders.txt'])
      await apply(1 - first, { decisions: { 'Ders.txt': 'remote' } })
      const chosen = first === 0 ? 'A' : 'B'
      assert.deepEqual(read(), [chosen, chosen])
      assert.ok(recoveryList(peers[1 - first]).length)
      for (let syncPass = 0; syncPass < 2; syncPass++)
        for (const peerIndex of order) assert.deepEqual(await apply(peerIndex), ['✓'])
      fs.writeFileSync(files[first], 'C')
      assert.deepEqual(await apply(1 - first), ['↻ Ders.txt'])
      assert.deepEqual(read(), ['C', 'C'])
      for (const peerIndex of order) assert.deepEqual(await apply(peerIndex), ['✓'])
    },
  )
}
test('B11-07 old false common hash cannot hide divergent originals', async (context) => {
  const { files, peers, run } = await setupSyncPair(context)
  fs.writeFileSync(files[0], 'left')
  fs.writeFileSync(files[1], 'right')
  for (const peerIndex of [0, 1]) {
    peers[peerIndex].run(
      'UPDATE sync SET hash=? WHERE path=?',
      hashBytes(peerIndex === 0 ? 'right' : 'left'),
      'Ders.txt',
    )
    assert.deepEqual((await run(peerIndex, 'preview')).items, ['≠ Ders.txt'])
  }
})

test('B11-05 pending and refusal preserve the old endpoint before a verified update', async (context) => {
  const { peers, pins, boot, folders } = await setupSyncPair(context)
  const [leftPin, rightPin] = pins
  const rightPeer = peers[1],
    port = peers[0].port
  rightPeer.autoAccept(leftPin, true)
  rightPeer.permissions(leftPin, ['file', 'folder', 'link'])
  const previousPeer = rightPeer.peer(leftPin)
  const transferId = await rightPeer.queue(leftPin, path.join(folders[1], 'Ders.txt'))
  const config = rightPeer.setting('syncConfig:' + leftPin)
  peers[0].close()
  const lock = net.createServer((socket) => socket.destroy())
  lock.listen(port, '127.0.0.1')
  await once(lock, 'listening')
  context.after(() => lock.close())
  await boot(0)
  const leftPeer = peers[0]
  assert.notEqual(leftPeer.port, port)
  for (const accept of [false, true]) {
    const invite = leftPeer.invite()
    const attempt = rightPeer.pair(invite)
    const deadline = Date.now() + 5000
    while (!leftPeer.pending.size && Date.now() < deadline) await delay(20)
    assert.equal(leftPeer.pending.size, 1)
    assert.deepEqual(rightPeer.peer(leftPin), previousPeer)
    leftPeer.approve(leftPeer.pending.keys().next().value, accept)
    if (accept) await attempt
    else {
      await assert.rejects(attempt, /DENIED/)
      assert.deepEqual(rightPeer.peer(leftPin), previousPeer)
    }
    await assert.rejects(rightPeer.pair(invite), /INVITE/)
  }
  assert.equal(rightPeer.peer(leftPin).port, leftPeer.port)
  assert.deepEqual(rightPeer.peer(leftPin).permissions, ['file', 'folder', 'link'])
  assert.deepEqual(leftPeer.peer(rightPin).permissions, ['file', 'folder'])
  assert.equal(rightPeer.job(transferId).status, 'queued')
  assert.equal(rightPeer.setting('syncConfig:' + leftPin), config)
  assert.equal(rightPeer.state().peers[0].auto, true)
  assert.equal(rightPeer.state().peers.length, 1)
  assert.equal(leftPeer.state().peers.length, 1)
  await assert.rejects(rightPeer.pair({ ...leftPeer.invite(), expires: 1 }), /EXPIRED/)
  assert.equal(rightPeer.peer(leftPin).port, leftPeer.port)
})

test('B11-05 approval never binds an existing identity to the wrong listener', async (context) => {
  const {
    peers: [leftPeer, rightPeer],
    pins: [, rightPin],
  } = await setupSyncPair(context)
  const previous = leftPeer.peer(rightPin)
  const invitation = leftPeer.invite()
  const outcome = requestPeer(rightPeer.keys, invitation, 'pair', {
    token: invitation.token,
    port: leftPeer.port,
    name: 'Office',
  }).then(
    (value) => ({ value }),
    (error) => ({ error }),
  )
  const deadline = Date.now() + 5000
  while (!leftPeer.pending.size && Date.now() < deadline) await delay(20)
  assert.equal(leftPeer.pending.size, 1)
  leftPeer.approve(leftPeer.pending.keys().next().value, true)
  const result = await outcome
  assert.match(result.error?.message || 'accepted', /IDENTITY|DENIED/)
  assert.deepEqual(leftPeer.peer(rightPin), previous)
  await leftPeer.call(rightPin, 'hello')
})

test('B11-05 virtual LAN address change verifies TLS, including reuse by a namesake', async (context) => {
  const {
    peers,
    pins: [leftPin],
    root,
  } = await setupSyncPair(context)
  const [leftPeer, rightPeer] = peers
  const other = await new BridgePeer(path.join(root, 'namesake'), 'Office').open()
  peers.push(other)
  const original = tls.connect.bind(tls)
  const addresses = new Map([
    ['192.168.50.20', leftPeer.port],
    ['192.168.50.21', other.port],
  ])
  // Route only the two test addresses to local TLS listeners. Both peers still validate certificates.
  context.mock.method(tls, 'connect', (options, ...args) => {
    const port = addresses.get(options.host)
    if (!port) throw Error('Unexpected network route')
    return original({ ...options, host: '127.0.0.1', port }, ...args)
  })
  rightPeer.host = '192.168.50.30'
  const update = (host) => rightPeer.refreshAddress(leftPin, { host, port: 47361 })
  const grants = rightPeer.peer(leftPin).permissions
  await update('192.168.50.20')
  addresses.set('192.168.50.20', other.port)
  addresses.set('192.168.50.21', leftPeer.port)
  await assert.rejects(update('192.168.50.20'), /IDENTITY/)
  await update('192.168.50.21')
  assert.equal(rightPeer.peer(leftPin).host, '192.168.50.21')
  assert.deepEqual(rightPeer.peer(leftPin).permissions, grants)
  assert.equal(rightPeer.state().peers.length, 1)
  assert.equal((await rightPeer.call(leftPin, 'hello')).name, 'Office')
})

test('B11-05 forgetting while the new invitation is pending cannot restore access', async (context) => {
  const {
    peers: [leftPeer, rightPeer],
    pins: [leftPin],
  } = await setupSyncPair(context)
  const result = rightPeer.pair(leftPeer.invite()).then(
    () => null,
    (error) => error,
  )
  const deadline = Date.now() + 5000
  while (!leftPeer.pending.size && Date.now() < deadline) await delay(20)
  assert.equal(leftPeer.pending.size, 1)
  rightPeer.forget(leftPin)
  leftPeer.approve(leftPeer.pending.keys().next().value, true)
  assert.match((await result)?.message || 'accepted', /DENIED|OFFLINE/)
  assert.throws(() => rightPeer.peer(leftPin), /DENIED/)
})
