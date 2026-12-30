import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { TransferStore } from '../crates/core/store.mjs'
import { pathToFileURL } from 'node:url'
import { randomBytes, randomUUID } from 'node:crypto'
import { workspace } from './support.mjs'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { recoveryList, restoreBackup } from '../crates/core/recovery.mjs'
import { hashBytes, protocol } from '../crates/core/guard.mjs'
import { validateClipboard, clipboardBounds } from '../crates/core/clipboard.mjs'

test('B11-04 independent byte and pixel ceilings and a real PNG', (context) => {
  const folder = workspace(context)
  clipboardBounds(20971520, 1, 1)
  assert.throws(() => clipboardBounds(20971521, 1, 1), /TOO_LARGE/)
  clipboardBounds(1, 6000, 6000)
  assert.throws(() => clipboardBounds(1, 36000001, 1), /TOO_LARGE/)
  const file = 'apps/desktop/src-tauri/icons/icon.png'
  const dims = validateClipboard(file, 'image.png')
  assert.ok(dims.width > 0 && dims.height > 0)
  const damaged = fs.readFileSync(file)
  damaged[damaged.length - 1] ^= 1
  const broken = path.join(folder, 'broken.png')
  fs.writeFileSync(broken, damaged)
  assert.throws(() => validateClipboard(broken, 'image.png'), /INTEGRITY/)
})

const oldRevision = 'a63b1ccc98c0d0fa9520bb730036e0a1ee0979fe'
const hasReference =
  fs.existsSync('.git') &&
  spawnSync('git', ['cat-file', '-e', oldRevision + '^{commit}'], { windowsHide: true }).status ===
    0

test('001.sql fixture keeps legacy undo, permissions and partial transfer during upgrade', (context) => {
  if (!hasReference)
    context.diagnostic(
      'Reference commit unavailable. Only the 001.sql fixture ran, no mixed-version TLS test.',
    )
  const root = workspace(context)
  const filesDir = path.join(root, 'files')
  fs.mkdirSync(filesDir)
  const { dev, ino } = fs.statSync(filesDir, { bigint: true })
  const backup = path.join(filesDir, '.bridge-undo-' + randomUUID())
  const pin = 'a'.repeat(64),
    transferId = randomUUID()
  fs.writeFileSync(backup, 'old')
  fs.writeFileSync(path.join(filesDir, 'test.txt'), 'current')
  const db = new DatabaseSync(path.join(root, 'bridge.sqlite'))
  try {
    db.exec(fs.readFileSync('crates/core/001.sql', 'utf8'))
    db.prepare('INSERT INTO peers VALUES (?,?,?,?,?)').run(pin, 'Fixture', null, null, '["file"]')
    const settings = db.prepare('INSERT INTO settings VALUES (?,?)')
    settings.run(
      'syncConfig:' + pin,
      JSON.stringify({ dir: filesDir, dev: String(dev), ino: String(ino) }),
    )
    settings.run('undo:' + pin, JSON.stringify([{ name: 'test.txt', backup }]))
    db.prepare(
      "INSERT INTO jobs VALUES (?,?,'in','file','bytes.bin',4,?,NULL,2,'receiving',NULL,1)",
    ).run(transferId, pin, hashBytes('data'))
  } finally {
    db.close()
  }
  const store = new TransferStore(root)
  try {
    assert.deepEqual(store.peer(pin).permissions, ['file'])
    assert.equal(store.job(transferId).offset, 2)
    const rows = recoveryList(store)
    assert.equal(rows.length, 1)
    restoreBackup(store, { id: rows[0].id })
    assert.equal(fs.readFileSync(path.join(filesDir, 'test.txt'), 'utf8'), 'current')
    assert.equal(fs.readFileSync(path.join(filesDir, 'test (1).txt'), 'utf8'), 'old')
    assert.ok(fs.statSync(path.join(root, 'before-1.1.sqlite')).size > 0)
  } finally {
    store.db.close()
  }
})
function loadLegacyModules(root) {
  const options = { windowsHide: true }
  const list = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', oldRevision, 'crates', 'protocol'],
    options,
  )
    .toString()
    .trim()
    .split(/\r?\n/)
  for (const name of list.filter((fileName) => /\.(mjs|json|sql|ps1)$/.test(fileName))) {
    const output = path.join(root, name)
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.writeFileSync(output, execFileSync('git', ['show', oldRevision + ':' + name], options))
  }
  return import(pathToFileURL(path.join(root, 'crates/transport/peer.mjs')))
}
if (hasReference)
  test('1.0 ↔ 1.1 mixed peers, WAL snapshot, pending bytes, undo and two restarts', async (context) => {
    let cleanup
    const root = workspace({
      after: (cleanupWorkspace) => {
        cleanup = cleanupWorkspace
      },
    })
    const { BridgePeer: LegacyPeer } = await loadLegacyModules(root)
    const profile = path.join(root, 'old'),
      data = path.join(root, 'folder')
    const { manageShare } = await import(pathToFileURL(path.join(root, 'crates/core/sync.mjs')))
    const currentPeer = await new BridgePeer(path.join(root, 'new'), 'One').open()
    let legacyPeer = await new LegacyPeer(profile, 'Two').open()
    context.after(() => {
      currentPeer.close()
      legacyPeer?.close()
      cleanup()
    })
    const currentPin = currentPeer.keys.pin,
      legacyPin = legacyPeer.keys.pin
    currentPeer.addPeer(legacyPeer.invite())
    legacyPeer.addPeer(currentPeer.invite())
    const source = path.join(root, 'source')
    fs.mkdirSync(data)
    fs.mkdirSync(source)
    for (const [peer, pin, folder] of [
      [currentPeer, legacyPin, source],
      [legacyPeer, currentPin, data],
    ]) {
      peer.permissions(pin, ['file', 'folder'])
      await manageShare(peer, { pin, folder, op: 'select' })
    }
    for (const version of ['v1', 'v2']) {
      fs.writeFileSync(path.join(source, 'old.txt'), version)
      for (const operation of ['preview', 'apply'])
        await manageShare(legacyPeer, { pin: currentPin, folder: data, op: operation })
    }
    fs.writeFileSync(path.join(data, 'old.txt'), 'local edit')
    legacyPeer.setting('tray', '1')
    const bytes = randomBytes(protocol.chunk * 2 + 17),
      file = path.join(root, 'out.bin')
    fs.writeFileSync(file, bytes)
    for (const [sender, receiver] of [
      [currentPeer, legacyPeer],
      [legacyPeer, currentPeer],
    ]) {
      for (const interrupt of [false, true, true, true]) {
        const transferId = await sender.queue(receiver.keys.pin, file)
        assert.equal((await sender.send(transferId)).status, 'pending')
        receiver.control(transferId, 'accept')
        if (interrupt)
          await sender.call(
            receiver.keys.pin,
            'chunk/' + transferId + '/0',
            bytes.subarray(0, protocol.chunk),
          )
        const result = await sender.send(transferId)
        assert.equal(result.sent, bytes.length - (interrupt ? protocol.chunk : 0))
        assert.deepEqual(fs.readFileSync(receiver.job(transferId).file), bytes)
        assert.equal(
          (await sender.call(receiver.keys.pin, 'offer', sender.job(transferId))).status,
          'done',
        )
      }
    }
    const pending = {
      id: randomUUID(),
      kind: 'file',
      size: bytes.length,
      sha: hashBytes(bytes),
      name: 'unfinished.bin',
    }
    legacyPeer.incoming(currentPin, pending)
    legacyPeer.control(pending.id, 'accept')
    await currentPeer.call(
      legacyPin,
      'chunk/' + pending.id + '/0',
      bytes.subarray(0, protocol.chunk),
    )
    legacyPeer.close()
    legacyPeer = null
    for (let restart = 0; restart < 2; restart++) {
      legacyPeer = await new BridgePeer(profile, 'Two').open()
      assert.equal(legacyPeer.keys.pin, legacyPin)
      assert.equal(legacyPeer.setting('tray'), '1')
      assert.deepEqual(legacyPeer.peer(currentPin).permissions, ['file', 'folder'])
      assert.equal(legacyPeer.job(pending.id).offset, protocol.chunk)
      assert.equal(recoveryList(legacyPeer).length, 1)
      assert.equal(legacyPeer.all("SELECT * FROM jobs WHERE status='done'").length, 8)
      if (!restart) {
        legacyPeer.close()
        legacyPeer = null
      }
    }
    const rollback = path.join(root, 'rollback')
    fs.mkdirSync(rollback)
    fs.copyFileSync(path.join(profile, 'before-1.1.sqlite'), path.join(rollback, 'bridge.sqlite'))
    fs.copyFileSync(path.join(profile, 'identity.json'), path.join(rollback, 'identity.json'))
    const old = await new LegacyPeer(rollback, 'Two').open()
    try {
      assert.equal(old.keys.pin, legacyPin)
      assert.equal(old.job(pending.id).offset, protocol.chunk)
      assert.equal(old.setting('tray'), '1')
      assert.deepEqual(old.peer(currentPin).permissions, ['file', 'folder'])
      assert.equal(JSON.parse(old.setting('undo:' + currentPin)).length, 1)
    } finally {
      old.close()
    }
    await currentPeer.refreshAddress(legacyPin, legacyPeer.invite())
    const end = await currentPeer.call(
      legacyPin,
      'chunk/' + pending.id + '/' + protocol.chunk,
      bytes.subarray(protocol.chunk),
    )
    assert.equal(end.status, 'done')
    assert.deepEqual(fs.readFileSync(legacyPeer.job(pending.id).file), bytes)
    legacyPeer.forget(currentPin)
    restoreBackup(legacyPeer, { id: recoveryList(legacyPeer)[0].id })
    assert.equal(fs.readFileSync(path.join(data, 'old (1).txt'), 'utf8'), 'v1')
    assert.equal(fs.readFileSync(path.join(data, 'old.txt'), 'utf8'), 'local edit')
    assert.throws(() => legacyPeer.peer(currentPin), /DENIED/)
  })
