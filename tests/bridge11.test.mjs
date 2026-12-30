import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function createPeerPair(context) {
  let cleanup
  const root = workspace({
    after: (cleanupWorkspace) => {
      cleanup = cleanupWorkspace
    },
  })
  const peers = new Set()
  const open = async (name, port = 0) => {
    const peer = await new BridgePeer(path.join(root, name), 'Tablet').open('127.0.0.1', port)
    peers.add(peer)
    return peer
  }
  const close = (peer) => {
    peer.close()
    peers.delete(peer)
  }
  context.after(() => {
    for (const peer of peers) peer.close()
    cleanup()
  })
  const leftPeer = await open('A'),
    rightPeer = await open('B')
  leftPeer.addPeer(rightPeer.invite())
  rightPeer.addPeer(leftPeer.invite())
  for (const [local, remote] of [
    [leftPeer, rightPeer],
    [rightPeer, leftPeer],
  ])
    local.permissions(remote.keys.pin, ['file', 'folder', 'clipboard', 'link'])
  return { root, leftPeer, rightPeer, open, close }
}

test('B11-04 refuse damaged PNG before publication, even with the right digest', async (context) => {
  const { leftPeer: sender, rightPeer: receiver } = await createPeerPair(context)
  const bytes = Buffer.from('89504e470d0a1a0a0000', 'hex')
  const transferId = randomUUID()
  receiver.incoming(sender.keys.pin, {
    name: 'x.png',
    kind: 'clipboard',
    sha: hashBytes(bytes),
    size: bytes.length,
    id: transferId,
  })
  receiver.control(transferId, 'accept')
  await assert.rejects(receiver.receive(sender.keys.pin, transferId, 0, bytes), /INVALID|INTEGRITY/)
  assert.equal(receiver.job(transferId).status, 'failed')
})

test('B11-05 changing address requires the original peer, preserves grants and never re-adds a forgotten peer', async (context) => {
  const { leftPeer, rightPeer, open, close } = await createPeerPair(context)
  const pin = rightPeer.keys.pin,
    previousPort = rightPeer.port
  const grants = leftPeer.peer(pin).permissions
  close(rightPeer)
  const other = await open('other', previousPort),
    moved = await open('B')
  await assert.rejects(
    leftPeer.refreshAddress(pin, { host: other.host, port: other.port }),
    /IDENTITY|DENIED/,
  )
  assert.equal(leftPeer.peer(pin).port, previousPort)
  await leftPeer.refreshAddress(pin, moved.invite())
  assert.equal(leftPeer.peer(pin).port, moved.port)
  assert.deepEqual(leftPeer.peer(pin).permissions, grants)
  assert.equal(leftPeer.state().peers.length, 1)
  assert.equal((await leftPeer.call(pin, 'hello')).name, 'Tablet')
  leftPeer.forget(pin)
  await assert.rejects(leftPeer.refreshAddress(pin, moved.invite()), /DENIED/)
  assert.equal(leftPeer.state().peers.length, 0)
})

test('B11-06 a failed paste retains bytes, a successful paste consumes only once and restart expires actions', async (context) => {
  const { leftPeer: sender, rightPeer: receiver, open, close } = await createPeerPair(context)
  const bytes = Buffer.from('Başarı\r\n✓')
  for (let transferIndex = 0; transferIndex < 3; transferIndex++) {
    const transferId = randomUUID()
    receiver.incoming(sender.keys.pin, {
      name: 'x.txt',
      kind: 'clipboard',
      sha: hashBytes(bytes),
      size: bytes.length,
      id: transferId,
    })
    receiver.control(transferId, 'accept')
    await receiver.receive(sender.keys.pin, transferId, 0, bytes)
    await assert.rejects(
      receiver.consume(transferId, 'copy', () => {
        throw Error('BUSY')
      }),
      /BUSY/,
    )
    assert.deepEqual(fs.readFileSync(receiver.job(transferId).file), bytes)
    assert.equal(receiver.state().jobs.find((job) => job.id === transferId).content, 'ready')
    let count = 0
    const use = () =>
      receiver.consume(transferId, 'copy', async () => {
        count++
        await Promise.resolve()
      })
    const results = await Promise.allSettled([use(), use()])
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    assert.equal(count, 1)
    assert.equal(receiver.state().jobs.find((job) => job.id === transferId).content, 'copied')
    assert.equal(receiver.job(transferId).file, null)
  }
  close(receiver)
  const reopened = await open('B')
  assert.ok(reopened.state().jobs.every((job) => job.content === 'expired'))
})

test('B11-06 links retain query and fragment on retry, open once, and respect revocation', async (context) => {
  const { leftPeer: sender, rightPeer: receiver } = await createPeerPair(context)
  const url = 'https://example.org/notes?topic=math&page=3#example'
  const body = Buffer.from(url)
  let opened = 0
  for (let index = 0; index < 4; index++) {
    const transferId = randomUUID()
    receiver.incoming(sender.keys.pin, {
      id: transferId,
      kind: 'link',
      name: 'Link.txt',
      size: body.length,
      sha: hashBytes(body),
    })
    receiver.control(transferId, 'accept')
    await receiver.receive(sender.keys.pin, transferId, 0, body)
    const openLink = () =>
      receiver.consume(transferId, 'openLink', ({ file }) => {
        assert.equal(fs.readFileSync(file, 'utf8'), url)
        opened++
      })
    if (index === 3) {
      receiver.permissions(sender.keys.pin, ['file'])
      await assert.rejects(openLink(), /DENIED/)
      const revoked = receiver.state().jobs.find((row) => row.id === transferId)
      assert.equal(revoked.available, 0)
      assert.equal(revoked.content, 'revoked')
      assert.equal(opened, 3)
    } else {
      await assert.rejects(
        receiver.consume(transferId, 'openLink', () => {
          throw Error('BUSY')
        }),
        /BUSY/,
      )
      assert.equal(fs.readFileSync(receiver.job(transferId).file, 'utf8'), url)
      const attempts = await Promise.allSettled([openLink(), openLink()])
      assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1)
      assert.equal(opened, index + 1)
      assert.equal(receiver.state().jobs.find((row) => row.id === transferId).content, 'used')
      assert.equal(receiver.job(transferId).file, null)
    }
  }
})

test('B11-07 three more syncs do not copy conflicts or overwrite the common digest', async (context) => {
  const { root, leftPeer, rightPeer } = await createPeerPair(context)
  const leftFolder = path.join(root, 'left'),
    rightFolder = path.join(root, 'right')
  fs.mkdirSync(leftFolder)
  fs.mkdirSync(rightFolder)
  const manageLeft = (operation) =>
    manageShare(leftPeer, { pin: rightPeer.keys.pin, folder: leftFolder, op: operation })
  const manageRight = (operation) =>
    manageShare(rightPeer, { pin: leftPeer.keys.pin, folder: rightFolder, op: operation })
  const sync = async (manageFolder) => {
    await manageFolder('preview')
    await manageFolder('apply')
  }
  await manageLeft('select')
  await manageRight('select')
  const leftFile = path.join(leftFolder, 'a.txt'),
    rightFile = path.join(rightFolder, 'a.txt')
  fs.writeFileSync(leftFile, 'common')
  await sync(manageRight)
  await sync(manageLeft)
  fs.writeFileSync(leftFile, 'left')
  fs.writeFileSync(rightFile, 'right')
  await sync(manageRight)
  assert.equal(
    rightPeer.one('SELECT hash FROM sync WHERE path=?', 'a.txt').hash,
    hashBytes('common'),
  )
  await sync(manageLeft)
  let blocks = 0
  for (const peer of [leftPeer, rightPeer]) {
    const request = peer.call.bind(peer)
    peer.call = (...args) => {
      if (args[1] === 'block') blocks++
      return request(...args)
    }
  }
  for (let syncPass = 0; syncPass < 3; syncPass++) {
    for (const manageFolder of [manageLeft, manageRight]) {
      assert.deepEqual((await manageFolder('preview')).items, ['≠ a.txt'])
      await manageFolder('apply')
    }
  }
  assert.equal(blocks, 0)
  for (const folder of [leftFolder, rightFolder]) {
    assert.deepEqual(
      fs
        .readdirSync(folder)
        .map((fileName) => fs.readFileSync(path.join(folder, fileName), 'utf8'))
        .sort(),
      ['left', 'right'],
    )
  }
  assert.equal(fs.readFileSync(leftFile, 'utf8'), 'left')
  assert.equal(fs.readFileSync(rightFile, 'utf8'), 'right')
})

test('F08 a mobile folder proposal needs two permissions, review and an unchanged two-way share', async (context) => {
  const { root, leftPeer: sender, rightPeer: receiver } = await createPeerPair(context)
  const folder = path.join(root, 'review')
  fs.mkdirSync(folder)
  const pin = sender.keys.pin
  const manage = (operation) => manageShare(receiver, { pin, folder, op: operation })
  await manage('select')
  receiver.autoAccept(pin, true)
  const manifest = await sender.call(receiver.keys.pin, 'manifest')
  assert.equal(manifest.canPropose, true)
  const file = path.join(folder, 'Lecture.txt')
  fs.writeFileSync(file, 'desktop')
  const data = Buffer.from('phone')
  const proposal = {
    id: randomUUID(),
    name: 'Lecture.txt',
    kind: 'file',
    sha: hashBytes(data),
    size: data.length,
    share: manifest.share,
    relative: 'Lecture.txt',
  }
  const offer = (extra) => sender.call(receiver.keys.pin, 'folderOffer', { ...proposal, ...extra })
  await assert.rejects(offer({ relative: '../Lecture.txt' }), /INVALID|DENIED|CONFLICT/)
  await assert.rejects(offer({ share: randomUUID() }), /CONFLICT|DENIED/)
  assert.equal((await offer()).status, 'pending')
  assert.equal(receiver.state().jobs[0].relative, 'Lecture.txt')
  receiver.control(proposal.id, 'accept')
  await sender.call(receiver.keys.pin, 'chunk/' + proposal.id + '/0', data)
  assert.deepEqual(fs.readdirSync(folder), ['Lecture.txt'])
  await receiver.importProposal(proposal.id)
  assert.equal(fs.readFileSync(file, 'utf8'), 'desktop')
  assert.equal(fs.readFileSync(path.join(folder, 'Lecture (1).txt'), 'utf8'), 'phone')
  await assert.rejects(receiver.importProposal(proposal.id))
  assert.equal((await offer()).status, 'done')
  await manageShare(receiver, { pin, folder, op: 'select', mode: 'source' })
  await assert.rejects(offer({ id: randomUUID() }), /DENIED|CONFLICT/)
})

test('B11-01 review missing files by direction and invalidate a failed plan', async (context) => {
  const { leftPeer, rightPeer, root } = await createPeerPair(context)
  const left = path.join(root, 'one'),
    right = path.join(root, 'two')
  fs.mkdirSync(left)
  fs.mkdirSync(right)
  const sourceFile = path.join(left, 's.txt'),
    destinationFile = path.join(right, 's.txt')
  fs.writeFileSync(sourceFile, 'same')
  await manageShare(leftPeer, {
    folder: left,
    pin: rightPeer.keys.pin,
    op: 'select',
    mode: 'source',
  })
  const manageRight = (operation, more = {}) =>
    manageShare(rightPeer, { folder: right, pin: leftPeer.keys.pin, op: operation, ...more })
  await manageRight('select')
  await manageRight('preview')
  await manageRight('apply')
  fs.unlinkSync(destinationFile)
  assert.deepEqual((await manageRight('preview')).items, ['? s.txt'])
  await manageRight('apply')
  assert.equal(fs.existsSync(destinationFile), false)
  await manageRight('preview')
  await manageRight('apply', { restoreMissing: true })
  assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'same')
  fs.writeFileSync(sourceFile, 'different')
  await manageRight('preview')
  fs.writeFileSync(destinationFile, 'changed')
  await assert.rejects(manageRight('apply'), /CONFLICT/)
  fs.writeFileSync(destinationFile, 'same')
  await assert.rejects(manageRight('apply'), /CONFLICT/)
  await manageRight('select', { mode: 'receive' })
  await manageRight('preview')
  await manageRight('apply')
  assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'same')
  let blocks = 0
  const send = rightPeer.call.bind(rightPeer)
  rightPeer.call = async (...args) => {
    if (args[1] === 'block') blocks++
    return send(...args)
  }
  for (let syncPass = 0; syncPass < 3; syncPass++) {
    assert.deepEqual((await manageRight('preview')).items, ['✓'])
    await manageRight('apply')
  }
  assert.equal(blocks, 0)
  const extraFiles = Array.from({ length: 256 }, (_, fileIndex) =>
    path.join(left, String(fileIndex) + '.txt'),
  )
  for (const name of extraFiles) fs.writeFileSync(name, '')
  await assert.rejects(manageRight('preview'), /TOO_LARGE/)
  assert.equal(fs.readFileSync(destinationFile, 'utf8'), 'same')
})
