import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes, protocol } from '../crates/core/guard.mjs'
test('live socket features', async (context) => {
  let cleanup
  const workspaceDir = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
  const leftPeer = await new BridgePeer(path.join(workspaceDir, 'A'), 'A').open()
  const rightPeer = await new BridgePeer(path.join(workspaceDir, 'B'), 'B').open()
  context.after(() => {
    leftPeer.close()
    rightPeer.close()
    cleanup()
  })
  const leftPin = leftPeer.keys.pin,
    rightPin = rightPeer.keys.pin
  leftPeer.addPeer(rightPeer.invite())
  rightPeer.addPeer(leftPeer.invite())
  const permissions = ['file', 'clipboard', 'link', 'folder']
  leftPeer.permissions(rightPin, permissions)
  rightPeer.permissions(leftPin, permissions)
  await context.test('automatic acceptance is per peer, inbox and file permission', async () => {
    const source = path.join(workspaceDir, 'auto.txt')
    fs.writeFileSync(source, 'one device')
    rightPeer.autoAccept(leftPin, true)
    const fileTransferId = await leftPeer.queue(rightPin, source)
    assert.equal((await leftPeer.send(fileTransferId)).status, 'done')
    assert.equal(fs.readFileSync(path.join(rightPeer.inbox, 'auto.txt'), 'utf8'), 'one device')
    const clipboardTransferId = await leftPeer.queue(rightPin, source, 'clipboard')
    assert.equal((await leftPeer.send(clipboardTransferId)).status, 'pending')
    rightPeer.control(clipboardTransferId, 'denied')
    rightPeer.permissions(leftPin, [])
    rightPeer.permissions(leftPin, permissions)
    assert.equal(rightPeer.state().peers[0].auto, false)
    const nextTransferId = await leftPeer.queue(rightPin, source)
    assert.equal((await leftPeer.send(nextTransferId)).status, 'pending')
    rightPeer.control(nextTransferId, 'denied')
  })
  await context.test(
    'clipboard and link transport · duplicate, Unicode, delivery acknowledgment',
    async () => {
      const values = [
        ['clipboard', 'İğne, ölçüm, 3,9 kΩ, ±12 V\r\nİkinci satır'],
        ['link', 'https://example.com/page?q=1#test'],
      ]
      for (const [kind, text] of values) {
        const file = path.join(workspaceDir, kind + '.txt')
        fs.writeFileSync(file, text)
        const transferId = await leftPeer.queue(rightPin, file, kind)
        await leftPeer.send(transferId)
        rightPeer.control(transferId, 'accept')
        assert.equal((await leftPeer.send(transferId)).status, 'done')
        const result = rightPeer.job(transferId)
        assert.equal(fs.readFileSync(result.file, 'utf8'), text)
        await assert.rejects(
          leftPeer.call(rightPin, 'chunk/' + transferId + '/0', Buffer.from(text)),
          /CONFLICT/,
        )
        rightPeer.clearPrivate(result)
        assert.ok(!fs.existsSync(result.file))
      }
    },
  )
  await context.test(
    'binary PNG sent for explicit paste, permission withdrawn mid-transfer',
    async () => {
      const file = path.join(workspaceDir, 'Clipboard.png')
      const png = fs.readFileSync('apps/desktop/src-tauri/icons/icon.png')
      fs.writeFileSync(file, png)
      const transferId = await leftPeer.queue(rightPin, file, 'clipboard')
      await leftPeer.send(transferId)
      rightPeer.control(transferId, 'accept')
      await leftPeer.send(transferId)
      assert.deepEqual(fs.readFileSync(rightPeer.job(transferId).file), png)
      const cancel = await leftPeer.queue(rightPin, file, 'clipboard')
      await leftPeer.send(cancel)
      rightPeer.control(cancel, 'accept')
      rightPeer.permissions(leftPin, ['file', 'folder'])
      await assert.rejects(leftPeer.send(cancel), /DENIED/)
      assert.equal(rightPeer.job(cancel).status, 'cancelled')
    },
  )
  await context.test(
    'poll/download and confirmed receipt · receiver has no listening endpoint',
    async () => {
      const file = path.join(workspaceDir, 'Return.txt')
      fs.writeFileSync(file, 'return')
      const transferId = await leftPeer.queue(rightPin, file)
      const item = (await rightPeer.call(leftPin, 'poll')).items.find(
        (offer) => offer.id === transferId,
      )
      const bytes = await rightPeer.call(leftPin, 'read/' + transferId, { offset: 0 }, true)
      assert.equal(item.sha, hashBytes(bytes))
      assert.notEqual(leftPeer.job(transferId).status, 'done')
      await assert.rejects(
        rightPeer.call(leftPin, 'receipt/' + transferId, {
          sha: hashBytes('bad'),
          size: bytes.length,
        }),
        /INTEGRITY/,
      )
      await rightPeer.call(leftPin, 'receipt/' + transferId, {
        sha: hashBytes(bytes),
        size: bytes.length,
      })
      assert.equal(leftPeer.job(transferId).status, 'done')
    },
  )
  await context.test(
    'sync preview, no-op pass, both changes preserved, rollback and permission denial',
    async () => {
      const left = path.join(workspaceDir, 'left'),
        right = path.join(workspaceDir, 'right')
      fs.mkdirSync(left)
      fs.mkdirSync(right)
      const manageLeft = (operation) =>
        manageShare(leftPeer, { pin: rightPin, folder: left, op: operation })
      await manageLeft('select')
      await manageShare(rightPeer, { pin: leftPin, folder: right, op: 'select' })
      const sourceFile = path.join(right, 'a.txt'),
        destinationFile = path.join(left, 'a.txt')
      fs.writeFileSync(sourceFile, 'first')
      assert.deepEqual((await manageLeft('preview')).items, ['+ a.txt'])
      assert.ok(!fs.existsSync(destinationFile))
      await manageLeft('apply')
      assert.deepEqual((await manageLeft('preview')).items, ['✓'])
      assert.deepEqual((await manageLeft('apply')).items, [])
      fs.writeFileSync(sourceFile, 'second')
      await manageLeft('preview')
      await manageLeft('apply')
      assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'second')
      await manageLeft('undo')
      assert.equal(fs.readFileSync(path.join(left, 'a (1).txt'), 'utf8'), 'first')
      fs.writeFileSync(sourceFile, 'remote')
      fs.writeFileSync(destinationFile, 'local')
      assert.deepEqual((await manageLeft('preview')).items, ['≠ a.txt'])
      await manageLeft('apply')
      assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'local')
      assert.equal(fs.readFileSync(path.join(left, 'a (2).txt'), 'utf8'), 'remote')
      await assert.rejects(leftPeer.call(rightPin, 'block', { name: '../escape', offset: 0 }, true))
      rightPeer.permissions(leftPin, ['file'])
      await assert.rejects(manageLeft('preview'), /DENIED/)
      assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'local')
    },
  )
  await context.test(
    'recursive two-way review, source protection, opt-in recovery and inaccessible shares',
    async () => {
      leftPeer.permissions(rightPin, permissions)
      rightPeer.permissions(leftPin, permissions)
      const left = path.join(workspaceDir, 'nested-A'),
        right = path.join(workspaceDir, 'nested-B')
      for (const folder of [left, right])
        fs.mkdirSync(path.join(folder, 'Ödev'), { recursive: true })
      const manageLeft = (operation, options = {}) =>
        manageShare(leftPeer, { pin: rightPin, folder: left, op: operation, ...options })
      const manageRight = (operation, options = {}) =>
        manageShare(rightPeer, { pin: leftPin, folder: right, op: operation, ...options })
      const sync = async (manageFolder, options) => {
        await manageFolder('preview', options)
        return manageFolder('apply', options)
      }
      const local = path.join(left, 'Ödev', 'A.txt'),
        remote = path.join(right, 'Ödev', 'A.txt')
      fs.writeFileSync(local, 'v1')
      fs.writeFileSync(path.join(right, 'B.txt'), 'from B')
      fs.writeFileSync(path.join(right, 'skip.txt'), 'not shared')
      await manageLeft('select')
      await manageRight('select', { exclude: ['skip.txt'] })
      await sync(manageLeft)
      await sync(manageRight)
      assert.equal(fs.readFileSync(remote, 'utf8'), 'v1')
      assert.equal(fs.readFileSync(path.join(left, 'B.txt'), 'utf8'), 'from B')
      assert.equal(fs.existsSync(path.join(left, 'skip.txt')), false)
      await manageLeft('select', { mode: 'source' })
      await assert.rejects(manageLeft('preview'), /DENIED/)
      await manageRight('select', { mode: 'receive' })
      await sync(manageRight)
      fs.unlinkSync(local)
      assert.deepEqual((await manageRight('preview')).items, ['✓'])
      assert.equal(fs.existsSync(remote), true)
      const removalOptions = { allowRemove: true }
      assert.deepEqual((await manageRight('preview', removalOptions)).items, ['− Ödev/A.txt'])
      await manageRight('apply', removalOptions)
      assert.equal(fs.existsSync(remote), false)
      await manageRight('undo')
      assert.equal(fs.readFileSync(remote, 'utf8'), 'v1')
      await manageLeft('pause')
      await assert.rejects(manageRight('preview', removalOptions), /BUSY/)
      await manageLeft('resume')
      fs.renameSync(left, left + '-offline')
      await assert.rejects(manageRight('preview', removalOptions))
      assert.equal(fs.existsSync(remote), true)
      fs.renameSync(left + '-offline', left)
      await manageLeft('select', { mode: 'both' })
      await manageRight('select', { mode: 'both' })
      await manageRight('preview')
      fs.writeFileSync(path.join(left, 'new.txt'), 'arrived later')
      await assert.rejects(manageRight('apply'), /CONFLICT/)
      assert.equal(fs.existsSync(path.join(right, 'new.txt')), false)
    },
  )
  await context.test(
    'folder watcher and periodic reconciliation only propose changes, revoke stops watching',
    async () => {
      leftPeer.permissions(rightPin, permissions)
      rightPeer.permissions(leftPin, permissions)
      const left = path.join(workspaceDir, 'watch-left'),
        right = path.join(workspaceDir, 'watch-right')
      for (const folder of [left, right]) fs.mkdirSync(folder)
      await manageShare(leftPeer, { pin: rightPin, folder: left, op: 'select', mode: 'source' })
      await manageShare(rightPeer, { pin: leftPin, folder: right, op: 'select', mode: 'receive' })
      const expectChangeCount = async (count) => {
        await rightPeer.call(leftPin, 'hello')
        for (let attempt = 0; attempt < 50; attempt++) {
          const watch = rightPeer.watches.get(leftPin)
          if (!watch || (!watch.busy && watch.count !== null)) break
          await new Promise((resolve) => setTimeout(resolve, 40))
          if (!watch.busy && watch.checked === 0) await rightPeer.call(leftPin, 'hello')
        }
        assert.equal(rightPeer.state().peers.find((peer) => peer.pin === leftPin).changes, count)
      }
      await expectChangeCount(0)
      const token = leftPeer.watches.get(rightPin).rev
      fs.writeFileSync(path.join(left, 'one.txt'), '1')
      for (let attempt = 0; attempt < 50 && leftPeer.watches.get(rightPin).rev === token; attempt++)
        await new Promise((resolve) => setTimeout(resolve, 40))
      assert.notEqual(leftPeer.watches.get(rightPin).rev, token)
      await expectChangeCount(1)
      leftPeer.watches.get(rightPin).watcher?.close()
      fs.writeFileSync(path.join(left, 'two.txt'), '2')
      rightPeer.watches.get(leftPin).checked = Date.now() - 120001
      await expectChangeCount(2)
      assert.deepEqual(fs.readdirSync(right), [])
      rightPeer.permissions(leftPin, ['file'])
      assert.equal(rightPeer.watches.size, 0)
      leftPeer.permissions(rightPin, ['file'])
      assert.equal(leftPeer.watches.size, 0)
    },
  )
  await context.test(
    'folder blocks reject traversal, absolute paths, aliases, device names and junctions',
    async () => {
      leftPeer.permissions(rightPin, permissions)
      rightPeer.permissions(leftPin, permissions)
      const root = path.join(workspaceDir, 'folder-guards')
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
      const elsewhere = path.join(workspaceDir, 'outside-share')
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
  await context.test('unauthorized and expired commands, no desktop input generated', async () => {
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
      const transferId = randomUUID()
      const result = await leftPeer.call(rightPin, 'input', {
        id: transferId,
        op: 'request',
        at: Date.now(),
      })
      assert.equal(result.status, 'pending')
      assert.equal(result.textOnly, process.platform === 'darwin')
      await assert.rejects(
        leftPeer.call(rightPin, 'input', { id: transferId, op: 'request', at: Date.now() }),
        /CONFLICT/,
      )
      await assert.rejects(
        leftPeer.call(rightPin, 'input', {
          id: randomUUID(),
          session: transferId,
          op: 'tap',
          at: Date.now(),
        }),
        /DENIED/,
      )
      rightPeer.permissions(leftPin, ['file'])
      assert.equal(rightPeer.controlState, null)
    }
  })
  await context.test('space limit, changed source, pause and resume', async () => {
    const file = path.join(workspaceDir, 'changing.txt')
    fs.writeFileSync(file, 'before')
    const transferId = await leftPeer.queue(rightPin, file)
    await leftPeer.send(transferId)
    const actual = fs.statfsSync
    try {
      fs.statfsSync = () => ({ bavail: 0, bsize: 4096 })
      assert.throws(() => rightPeer.control(transferId, 'accept'), /SPACE/)
      assert.equal(rightPeer.job(transferId).status, 'pending')
    } finally {
      fs.statfsSync = actual
    }
    rightPeer.control(transferId, 'accept')
    rightPeer.control(transferId, 'pause')
    assert.equal((await leftPeer.send(transferId)).status, 'paused')
    rightPeer.control(transferId, 'resume')
    fs.writeFileSync(file, 'change')
    await assert.rejects(leftPeer.send(transferId), /INTEGRITY/)
    assert.equal(rightPeer.job(transferId).offset, 0)
    assert.ok(!fs.existsSync(path.join(rightPeer.inbox, 'changing.txt')))
  })
  await context.test('oversized and invalid operations rejected', async () => {
    await assert.rejects(
      leftPeer.call(rightPin, 'hello', { data: 'x'.repeat(17000) }),
      /TOO_LARGE|OFFLINE/,
    )
    await assert.rejects(leftPeer.call(rightPin, 'unknown'), /INVALID/)
  })
})
