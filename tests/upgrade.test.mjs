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

test('B11-04 independent byte and pixel ceilings and a real PNG', (t) => {
  const folder = workspace(t)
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

test('001.sql fixture keeps legacy undo, permissions and partial transfer during upgrade', (t) => {
  if (!hasReference)
    t.diagnostic(
      'Reference commit unavailable. Only the 001.sql fixture ran, no mixed-version TLS test.',
    )
  const root = workspace(t)
  const dir = path.join(root, 'files')
  fs.mkdirSync(dir)
  const { dev, ino } = fs.statSync(dir, { bigint: true })
  const backup = path.join(dir, '.bridge-undo-' + randomUUID())
  const pin = 'a'.repeat(64),
    id = randomUUID()
  fs.writeFileSync(backup, 'old')
  fs.writeFileSync(path.join(dir, 'test.txt'), 'current')
  const db = new DatabaseSync(path.join(root, 'bridge.sqlite'))
  try {
    db.exec(fs.readFileSync('crates/core/001.sql', 'utf8'))
    db.prepare('INSERT INTO peers VALUES (?,?,?,?,?)').run(pin, 'Fixture', null, null, '["file"]')
    const settings = db.prepare('INSERT INTO settings VALUES (?,?)')
    settings.run('syncConfig:' + pin, JSON.stringify({ dir, dev: String(dev), ino: String(ino) }))
    settings.run('undo:' + pin, JSON.stringify([{ name: 'test.txt', backup }]))
    db.prepare(
      "INSERT INTO jobs VALUES (?,?,'in','file','bytes.bin',4,?,NULL,2,'receiving',NULL,1)",
    ).run(id, pin, hashBytes('data'))
  } finally {
    db.close()
  }
  const store = new TransferStore(root)
  try {
    assert.deepEqual(store.peer(pin).permissions, ['file'])
    assert.equal(store.job(id).offset, 2)
    const rows = recoveryList(store)
    assert.equal(rows.length, 1)
    restoreBackup(store, { id: rows[0].id })
    assert.equal(fs.readFileSync(path.join(dir, 'test.txt'), 'utf8'), 'current')
    assert.equal(fs.readFileSync(path.join(dir, 'test (1).txt'), 'utf8'), 'old')
    assert.ok(fs.statSync(path.join(root, 'before-1.1.sqlite')).size > 0)
  } finally {
    store.db.close()
  }
})
function materialize(root) {
  const options = { windowsHide: true }
  const list = execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', oldRevision, 'crates', 'protocol'],
    options,
  )
    .toString()
    .trim()
    .split(/\r?\n/)
  for (const name of list.filter((n) => /\.(mjs|json|sql|ps1)$/.test(n))) {
    const output = path.join(root, name)
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.writeFileSync(output, execFileSync('git', ['show', oldRevision + ':' + name], options))
  }
  return import(pathToFileURL(path.join(root, 'crates/transport/peer.mjs')))
}
if (hasReference)
  test('1.0 ↔ 1.1 mixed peers, WAL snapshot, pending bytes, undo and two restarts', async (t) => {
    let cleanup
    const root = workspace({
      after: (fn) => {
        cleanup = fn
      },
    })
    const { BridgePeer: Legacy } = await materialize(root)
    const profile = path.join(root, 'old'),
      data = path.join(root, 'folder')
    const { manageShare } = await import(pathToFileURL(path.join(root, 'crates/core/sync.mjs')))
    const a = await new BridgePeer(path.join(root, 'new'), 'One').open()
    let b = await new Legacy(profile, 'Two').open()
    t.after(() => {
      a.close()
      b?.close()
      cleanup()
    })
    const ap = a.keys.pin,
      bp = b.keys.pin
    a.addPeer(b.invite())
    b.addPeer(a.invite())
    const source = path.join(root, 'source')
    fs.mkdirSync(data)
    fs.mkdirSync(source)
    for (const [p, pin, folder] of [
      [a, bp, source],
      [b, ap, data],
    ]) {
      p.permissions(pin, ['file', 'folder'])
      await manageShare(p, { pin, folder, op: 'select' })
    }
    for (const version of ['v1', 'v2']) {
      fs.writeFileSync(path.join(source, 'old.txt'), version)
      for (const op of ['preview', 'apply']) await manageShare(b, { pin: ap, folder: data, op })
    }
    fs.writeFileSync(path.join(data, 'old.txt'), 'local edit')
    b.setting('tray', '1')
    const bytes = randomBytes(protocol.chunk * 2 + 17),
      file = path.join(root, 'out.bin')
    fs.writeFileSync(file, bytes)
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      for (const interrupt of [false, true, true, true]) {
        const id = await from.queue(to.keys.pin, file)
        assert.equal((await from.send(id)).status, 'pending')
        to.control(id, 'accept')
        if (interrupt)
          await from.call(to.keys.pin, 'chunk/' + id + '/0', bytes.subarray(0, protocol.chunk))
        const result = await from.send(id)
        assert.equal(result.sent, bytes.length - (interrupt ? protocol.chunk : 0))
        assert.deepEqual(fs.readFileSync(to.job(id).file), bytes)
        assert.equal((await from.call(to.keys.pin, 'offer', from.job(id))).status, 'done')
      }
    }
    const pending = {
      id: randomUUID(),
      kind: 'file',
      size: bytes.length,
      sha: hashBytes(bytes),
      name: 'unfinished.bin',
    }
    b.incoming(ap, pending)
    b.control(pending.id, 'accept')
    await a.call(bp, 'chunk/' + pending.id + '/0', bytes.subarray(0, protocol.chunk))
    b.close()
    b = null
    for (let n = 0; n < 2; n++) {
      b = await new BridgePeer(profile, 'Two').open()
      assert.equal(b.keys.pin, bp)
      assert.equal(b.setting('tray'), '1')
      assert.deepEqual(b.peer(ap).permissions, ['file', 'folder'])
      assert.equal(b.job(pending.id).offset, protocol.chunk)
      assert.equal(recoveryList(b).length, 1)
      assert.equal(b.all("SELECT * FROM jobs WHERE status='done'").length, 8)
      if (!n) {
        b.close()
        b = null
      }
    }
    const rollback = path.join(root, 'rollback')
    fs.mkdirSync(rollback)
    fs.copyFileSync(path.join(profile, 'before-1.1.sqlite'), path.join(rollback, 'bridge.sqlite'))
    fs.copyFileSync(path.join(profile, 'identity.json'), path.join(rollback, 'identity.json'))
    const old = await new Legacy(rollback, 'Two').open()
    try {
      assert.equal(old.keys.pin, bp)
      assert.equal(old.job(pending.id).offset, protocol.chunk)
      assert.equal(old.setting('tray'), '1')
      assert.deepEqual(old.peer(ap).permissions, ['file', 'folder'])
      assert.equal(JSON.parse(old.setting('undo:' + ap)).length, 1)
    } finally {
      old.close()
    }
    await a.refreshAddress(bp, b.invite())
    const end = await a.call(
      bp,
      'chunk/' + pending.id + '/' + protocol.chunk,
      bytes.subarray(protocol.chunk),
    )
    assert.equal(end.status, 'done')
    assert.deepEqual(fs.readFileSync(b.job(pending.id).file), bytes)
    b.forget(ap)
    restoreBackup(b, { id: recoveryList(b)[0].id })
    assert.equal(fs.readFileSync(path.join(data, 'old (1).txt'), 'utf8'), 'v1')
    assert.equal(fs.readFileSync(path.join(data, 'old.txt'), 'utf8'), 'local edit')
    assert.throws(() => b.peer(ap), /DENIED/)
  })
