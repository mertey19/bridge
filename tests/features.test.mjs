import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes, protocol } from '../crates/core/guard.mjs'
test('live socket features', async (t) => {
  let cleanup
  const dir = workspace({ after: (fn) => (cleanup = fn) })
  const leftPeer = await new BridgePeer(path.join(dir, 'A'), 'A').open()
  const rightPeer = await new BridgePeer(path.join(dir, 'B'), 'B').open()
  t.after(() => {
    leftPeer.close()
    rightPeer.close()
    cleanup()
  })
  const leftPin = leftPeer.keys.pin,
    rightPin = rightPeer.keys.pin
  leftPeer.addPeer(rightPeer.invite())
  rightPeer.addPeer(leftPeer.invite())
  const enable = ['file', 'clipboard', 'link', 'folder']
  leftPeer.permissions(rightPin, enable)
  rightPeer.permissions(leftPin, enable)
  await t.test('automatic acceptance is per peer, inbox and file permission', async () => {
    const source = path.join(dir, 'auto.txt')
    fs.writeFileSync(source, 'one device')
    rightPeer.autoAccept(leftPin, true)
    const send = await leftPeer.queue(rightPin, source)
    assert.equal((await leftPeer.send(send)).status, 'done')
    assert.equal(fs.readFileSync(path.join(rightPeer.inbox, 'auto.txt'), 'utf8'), 'one device')
    const clip = await leftPeer.queue(rightPin, source, 'clipboard')
    assert.equal((await leftPeer.send(clip)).status, 'pending')
    rightPeer.control(clip, 'denied')
    rightPeer.permissions(leftPin, [])
    rightPeer.permissions(leftPin, enable)
    assert.equal(rightPeer.state().peers[0].auto, false)
    const next = await leftPeer.queue(rightPin, source)
    assert.equal((await leftPeer.send(next)).status, 'pending')
    rightPeer.control(next, 'denied')
  })
  await t.test(
    'clipboard and link transport · duplicate, Unicode, delivery acknowledgment',
    async () => {
      const values = [
        ['clipboard', 'İğne, ölçüm, 3,9 kΩ, ±12 V\r\nİkinci satır'],
        ['link', 'https://example.com/page?q=1#test'],
      ]
      for (const [kind, text] of values) {
        const file = path.join(dir, kind + '.txt')
        fs.writeFileSync(file, text)
        const id = await leftPeer.queue(rightPin, file, kind)
        await leftPeer.send(id)
        rightPeer.control(id, 'accept')
        assert.equal((await leftPeer.send(id)).status, 'done')
        const result = rightPeer.job(id)
        assert.equal(fs.readFileSync(result.file, 'utf8'), text)
        await assert.rejects(
          leftPeer.call(rightPin, 'chunk/' + id + '/0', Buffer.from(text)),
          /CONFLICT/,
        )
        rightPeer.clearPrivate(result)
        assert.ok(!fs.existsSync(result.file))
      }
    },
  )
  await t.test(
    'binary PNG sent for explicit paste, permission withdrawn mid-transfer',
    async () => {
      const file = path.join(dir, 'Clipboard.png')
      const png = fs.readFileSync('apps/desktop/src-tauri/icons/icon.png')
      fs.writeFileSync(file, png)
      const id = await leftPeer.queue(rightPin, file, 'clipboard')
      await leftPeer.send(id)
      rightPeer.control(id, 'accept')
      await leftPeer.send(id)
      assert.deepEqual(fs.readFileSync(rightPeer.job(id).file), png)
      const cancel = await leftPeer.queue(rightPin, file, 'clipboard')
      await leftPeer.send(cancel)
      rightPeer.control(cancel, 'accept')
      rightPeer.permissions(leftPin, ['file', 'folder'])
      await assert.rejects(leftPeer.send(cancel), /DENIED/)
      assert.equal(rightPeer.job(cancel).status, 'cancelled')
    },
  )
  await t.test(
    'poll/download and confirmed receipt · receiver has no listening endpoint',
    async () => {
      const file = path.join(dir, 'Return.txt')
      fs.writeFileSync(file, 'return')
      const id = await leftPeer.queue(rightPin, file)
      const item = (await rightPeer.call(leftPin, 'poll')).items.find((i) => i.id === id)
      const bytes = await rightPeer.call(leftPin, 'read/' + id, { offset: 0 }, true)
      assert.equal(item.sha, hashBytes(bytes))
      assert.notEqual(leftPeer.job(id).status, 'done')
      await assert.rejects(
        rightPeer.call(leftPin, 'receipt/' + id, { sha: hashBytes('bad'), size: bytes.length }),
        /INTEGRITY/,
      )
      await rightPeer.call(leftPin, 'receipt/' + id, { sha: hashBytes(bytes), size: bytes.length })
      assert.equal(leftPeer.job(id).status, 'done')
    },
  )
  await t.test(
    'sync preview, no-op pass, both changes preserved, rollback and permission denial',
    async () => {
      const left = path.join(dir, 'left'),
        right = path.join(dir, 'right')
      fs.mkdirSync(left)
      fs.mkdirSync(right)
      const run = (op) => manageShare(leftPeer, { pin: rightPin, folder: left, op })
      await run('select')
      await manageShare(rightPeer, { pin: leftPin, folder: right, op: 'select' })
      const src = path.join(right, 'a.txt'),
        dest = path.join(left, 'a.txt')
      fs.writeFileSync(src, 'first')
      assert.deepEqual((await run('preview')).items, ['+ a.txt'])
      assert.ok(!fs.existsSync(dest))
      await run('apply')
      assert.deepEqual((await run('preview')).items, ['✓'])
      assert.deepEqual((await run('apply')).items, [])
      fs.writeFileSync(src, 'second')
      await run('preview')
      await run('apply')
      assert.equal(fs.readFileSync(dest, 'utf8'), 'second')
      await run('undo')
      assert.equal(fs.readFileSync(path.join(left, 'a (1).txt'), 'utf8'), 'first')
      fs.writeFileSync(src, 'remote')
      fs.writeFileSync(dest, 'local')
      assert.deepEqual((await run('preview')).items, ['≠ a.txt'])
      await run('apply')
      assert.equal(fs.readFileSync(dest, 'utf8'), 'local')
      assert.equal(fs.readFileSync(path.join(left, 'a (2).txt'), 'utf8'), 'remote')
      await assert.rejects(leftPeer.call(rightPin, 'block', { name: '../escape', offset: 0 }, true))
      rightPeer.permissions(leftPin, ['file'])
      await assert.rejects(run('preview'), /DENIED/)
      assert.equal(fs.readFileSync(dest, 'utf8'), 'local')
    },
  )
  await t.test(
    'recursive two-way review, source protection, opt-in recovery and inaccessible shares',
    async () => {
      leftPeer.permissions(rightPin, enable)
      rightPeer.permissions(leftPin, enable)
      const left = path.join(dir, 'nested-A'),
        right = path.join(dir, 'nested-B')
      for (const folder of [left, right])
        fs.mkdirSync(path.join(folder, 'Ödev'), { recursive: true })
      const A = (op, opts = {}) =>
        manageShare(leftPeer, { pin: rightPin, folder: left, op, ...opts })
      const B = (op, opts = {}) =>
        manageShare(rightPeer, { pin: leftPin, folder: right, op, ...opts })
      const sync = async (fn, opts) => {
        await fn('preview', opts)
        return fn('apply', opts)
      }
      const local = path.join(left, 'Ödev', 'A.txt'),
        remote = path.join(right, 'Ödev', 'A.txt')
      fs.writeFileSync(local, 'v1')
      fs.writeFileSync(path.join(right, 'B.txt'), 'from B')
      fs.writeFileSync(path.join(right, 'skip.txt'), 'not shared')
      await A('select')
      await B('select', { exclude: ['skip.txt'] })
      await sync(A)
      await sync(B)
      assert.equal(fs.readFileSync(remote, 'utf8'), 'v1')
      assert.equal(fs.readFileSync(path.join(left, 'B.txt'), 'utf8'), 'from B')
      assert.equal(fs.existsSync(path.join(left, 'skip.txt')), false)
      await A('select', { mode: 'source' })
      await assert.rejects(A('preview'), /DENIED/)
      await B('select', { mode: 'receive' })
      await sync(B)
      fs.unlinkSync(local)
      assert.deepEqual((await B('preview')).items, ['✓'])
      assert.equal(fs.existsSync(remote), true)
      const opt = { allowRemove: true }
      assert.deepEqual((await B('preview', opt)).items, ['− Ödev/A.txt'])
      await B('apply', opt)
      assert.equal(fs.existsSync(remote), false)
      await B('undo')
      assert.equal(fs.readFileSync(remote, 'utf8'), 'v1')
      await A('pause')
      await assert.rejects(B('preview', opt), /BUSY/)
      await A('resume')
      fs.renameSync(left, left + '-offline')
      await assert.rejects(B('preview', opt))
      assert.equal(fs.existsSync(remote), true)
      fs.renameSync(left + '-offline', left)
      await A('select', { mode: 'both' })
      await B('select', { mode: 'both' })
      await B('preview')
      fs.writeFileSync(path.join(left, 'new.txt'), 'arrived later')
      await assert.rejects(B('apply'), /CONFLICT/)
      assert.equal(fs.existsSync(path.join(right, 'new.txt')), false)
    },
  )
  await t.test(
    'folder watcher and periodic reconciliation only propose changes, revoke stops watching',
    async () => {
      leftPeer.permissions(rightPin, enable)
      rightPeer.permissions(leftPin, enable)
      const left = path.join(dir, 'watch-left'),
        right = path.join(dir, 'watch-right')
      for (const folder of [left, right]) fs.mkdirSync(folder)
      await manageShare(leftPeer, { pin: rightPin, folder: left, op: 'select', mode: 'source' })
      await manageShare(rightPeer, { pin: leftPin, folder: right, op: 'select', mode: 'receive' })
      const review = async (count) => {
        await rightPeer.call(leftPin, 'hello')
        for (let i = 0; i < 50 && rightPeer.watches.get(leftPin)?.busy; i++)
          await new Promise((resolve) => setTimeout(resolve, 40))
        assert.equal(rightPeer.state().peers.find((p) => p.pin === leftPin).changes, count)
      }
      await review(0)
      const token = leftPeer.watches.get(rightPin).rev
      fs.writeFileSync(path.join(left, 'one.txt'), '1')
      for (let i = 0; i < 50 && leftPeer.watches.get(rightPin).rev === token; i++)
        await new Promise((resolve) => setTimeout(resolve, 40))
      assert.notEqual(leftPeer.watches.get(rightPin).rev, token)
      await review(1)
      leftPeer.watches.get(rightPin).watcher?.close()
      fs.writeFileSync(path.join(left, 'two.txt'), '2')
      rightPeer.watches.get(leftPin).checked = Date.now() - 120001
      await review(2)
      assert.deepEqual(fs.readdirSync(right), [])
      rightPeer.permissions(leftPin, ['file'])
      assert.equal(rightPeer.watches.size, 0)
      leftPeer.permissions(rightPin, ['file'])
      assert.equal(leftPeer.watches.size, 0)
    },
  )
  await t.test(
    'folder blocks reject traversal, absolute paths, aliases, device names and junctions',
    async () => {
      leftPeer.permissions(rightPin, enable)
      rightPeer.permissions(leftPin, enable)
      const root = path.join(dir, 'folder-guards')
      fs.mkdirSync(root)
      fs.writeFileSync(path.join(root, 'ok.txt'), 'ready')
      await manageShare(leftPeer, { pin: rightPin, folder: root, op: 'select', mode: 'source' })
      const { share } = await rightPeer.call(leftPin, 'manifest')
      for (const name of [
        '../private',
        '/root',
        '/',
        'C:/Users',
        'NUL.txt',
        'x/../ok.txt',
        'a\\b',
        'E\u0301.pdf',
        '.bridge-undo-secret',
      ]) {
        await assert.rejects(
          rightPeer.call(leftPin, 'block', { share, name, offset: 0 }, true),
          /DENIED|INVALID|CONFLICT/,
        )
      }
      const elsewhere = path.join(dir, 'outside-share')
      fs.mkdirSync(elsewhere)
      fs.writeFileSync(path.join(elsewhere, 'private.txt'), 'protected')
      fs.symlinkSync(
        elsewhere,
        path.join(root, 'jump'),
        process.platform === 'win32' ? 'junction' : 'dir',
      )
      await assert.rejects(
        rightPeer.call(leftPin, 'block', { share, name: 'jump/private.txt', offset: 0 }, true),
        /DENIED/,
      )
      await assert.rejects(rightPeer.call(leftPin, 'manifest'), /DENIED/)
      assert.equal(fs.readFileSync(path.join(elsewhere, 'private.txt'), 'utf8'), 'protected')
      leftPeer.permissions(rightPin, ['file'])
      await assert.rejects(
        rightPeer.call(leftPin, 'block', { share, name: 'ok.txt', offset: 0 }, true),
        /DENIED/,
      )
    },
  )
  await t.test('unauthorized and expired commands, no desktop input generated', async () => {
    for (const mode of ['input', 'presentation', 'media']) {
      await assert.rejects(
        leftPeer.call(rightPin, mode, { id: randomUUID(), op: 'tap', at: Date.now() }),
        /DENIED/,
      )
      rightPeer.permissions(leftPin, ['file', mode])
      await assert.rejects(leftPeer.call(rightPin, mode, { id: randomUUID(), at: 1 }), /EXPIRED/)
    }
    rightPeer.permissions(leftPin, ['file', 'input'])
    await assert.rejects(
      leftPeer.call(rightPin, 'input', { id: randomUUID(), op: 'tap', at: Date.now() }),
      /DENIED|UNAVAILABLE/,
    )
    if (process.platform === 'win32' || process.platform === 'darwin') {
      const id = randomUUID()
      const result = await leftPeer.call(rightPin, 'input', { id, op: 'request', at: Date.now() })
      assert.equal(result.status, 'pending')
      assert.equal(result.textOnly, process.platform === 'darwin')
      await assert.rejects(
        leftPeer.call(rightPin, 'input', { id, op: 'request', at: Date.now() }),
        /CONFLICT/,
      )
      await assert.rejects(
        leftPeer.call(rightPin, 'input', {
          id: randomUUID(),
          session: id,
          op: 'tap',
          at: Date.now(),
        }),
        /DENIED/,
      )
      rightPeer.permissions(leftPin, ['file'])
      assert.equal(rightPeer.controlState, null)
    }
  })
  await t.test('space limit, changed source, pause and resume', async () => {
    const file = path.join(dir, 'changing.txt')
    fs.writeFileSync(file, 'before')
    const id = await leftPeer.queue(rightPin, file)
    await leftPeer.send(id)
    const actual = fs.statfsSync
    try {
      fs.statfsSync = () => ({ bavail: 0, bsize: 4096 })
      assert.throws(() => rightPeer.control(id, 'accept'), /SPACE/)
      assert.equal(rightPeer.job(id).status, 'pending')
    } finally {
      fs.statfsSync = actual
    }
    rightPeer.control(id, 'accept')
    rightPeer.control(id, 'pause')
    assert.equal((await leftPeer.send(id)).status, 'paused')
    rightPeer.control(id, 'resume')
    fs.writeFileSync(file, 'change')
    await assert.rejects(leftPeer.send(id), /INTEGRITY/)
    assert.equal(rightPeer.job(id).offset, 0)
    assert.ok(!fs.existsSync(path.join(rightPeer.inbox, 'changing.txt')))
  })
  await t.test('oversized and invalid operations rejected', async () => {
    await assert.rejects(
      leftPeer.call(rightPin, 'hello', { data: 'x'.repeat(17000) }),
      /TOO_LARGE|OFFLINE/,
    )
    await assert.rejects(leftPeer.call(rightPin, 'unknown'), /INVALID/)
  })
})
