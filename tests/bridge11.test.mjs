import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function pair(t) {
  let cleanup
  const root = workspace({
    after: (fn) => {
      cleanup = fn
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
  t.after(() => {
    for (const peer of peers) peer.close()
    cleanup()
  })
  const a = await open('A'),
    b = await open('B')
  a.addPeer(b.invite())
  b.addPeer(a.invite())
  for (const [local, remote] of [
    [a, b],
    [b, a],
  ])
    local.permissions(remote.keys.pin, ['file', 'folder', 'clipboard', 'link'])
  return { root, a, b, open, close }
}

test('B11-04 refuse damaged PNG before publication, even with the right digest', async (t) => {
  const { a, b } = await pair(t)
  const bytes = Buffer.from('89504e470d0a1a0a0000', 'hex')
  const id = randomUUID()
  b.incoming(a.keys.pin, {
    name: 'x.png',
    kind: 'clipboard',
    sha: hashBytes(bytes),
    size: bytes.length,
    id,
  })
  b.control(id, 'accept')
  await assert.rejects(b.receive(a.keys.pin, id, 0, bytes), /INVALID|INTEGRITY/)
  assert.equal(b.job(id).status, 'failed')
})

test('B11-05 changing address requires the original peer, preserves grants and never re-adds a forgotten peer', async (t) => {
  const { a, b, open, close } = await pair(t)
  const pin = b.keys.pin,
    old = b.port
  const grants = a.peer(pin).permissions
  close(b)
  const other = await open('other', old),
    moved = await open('B')
  await assert.rejects(
    a.refreshAddress(pin, { host: other.host, port: other.port }),
    /IDENTITY|DENIED/,
  )
  assert.equal(a.peer(pin).port, old)
  await a.refreshAddress(pin, moved.invite())
  assert.equal(a.peer(pin).port, moved.port)
  assert.deepEqual(a.peer(pin).permissions, grants)
  assert.equal(a.state().peers.length, 1)
  assert.equal((await a.call(pin, 'hello')).name, 'Tablet')
  a.forget(pin)
  await assert.rejects(a.refreshAddress(pin, moved.invite()), /DENIED/)
  assert.equal(a.state().peers.length, 0)
})

test('B11-06 a failed paste retains bytes, a successful paste consumes only once and restart expires actions', async (t) => {
  const { a, b, open, close } = await pair(t)
  const bytes = Buffer.from('Başarı\r\n✓')
  for (let i = 0; i < 3; i++) {
    const id = randomUUID()
    b.incoming(a.keys.pin, {
      name: 'x.txt',
      kind: 'clipboard',
      sha: hashBytes(bytes),
      size: bytes.length,
      id,
    })
    b.control(id, 'accept')
    await b.receive(a.keys.pin, id, 0, bytes)
    await assert.rejects(
      b.consume(id, 'copy', () => {
        throw Error('BUSY')
      }),
      /BUSY/,
    )
    assert.deepEqual(fs.readFileSync(b.job(id).file), bytes)
    assert.equal(b.state().jobs.find((job) => job.id === id).content, 'ready')
    let count = 0
    const use = () =>
      b.consume(id, 'copy', async () => {
        count++
        await Promise.resolve()
      })
    const results = await Promise.allSettled([use(), use()])
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
    assert.equal(count, 1)
    assert.equal(b.state().jobs.find((job) => job.id === id).content, 'copied')
    assert.equal(b.job(id).file, null)
  }
  close(b)
  const reopened = await open('B')
  assert.ok(reopened.state().jobs.every((job) => job.content === 'expired'))
})

test('B11-06 links retain query and fragment on retry, open once, and respect revocation', async (t) => {
  const { a, b } = await pair(t)
  const url = 'https://example.org/notes?topic=math&page=3#example'
  const body = Buffer.from(url)
  let opened = 0
  for (let index = 0; index < 4; index++) {
    const id = randomUUID()
    b.incoming(a.keys.pin, {
      id,
      kind: 'link',
      name: 'Link.txt',
      size: body.length,
      sha: hashBytes(body),
    })
    b.control(id, 'accept')
    await b.receive(a.keys.pin, id, 0, body)
    const open = () =>
      b.consume(id, 'openLink', ({ file }) => {
        assert.equal(fs.readFileSync(file, 'utf8'), url)
        opened++
      })
    if (index === 3) {
      b.permissions(a.keys.pin, ['file'])
      await assert.rejects(open(), /DENIED/)
      const revoked = b.state().jobs.find((row) => row.id === id)
      assert.equal(revoked.available,0)
      assert.equal(revoked.content,'revoked')
      assert.equal(opened, 3)
    } else {
      await assert.rejects(
        b.consume(id, 'openLink', () => {
          throw Error('BUSY')
        }),
        /BUSY/,
      )
      assert.equal(fs.readFileSync(b.job(id).file, 'utf8'), url)
      const attempts = await Promise.allSettled([open(), open()])
      assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1)
      assert.equal(opened, index + 1)
      assert.equal(b.state().jobs.find((row) => row.id === id).content, 'used')
      assert.equal(b.job(id).file, null)
    }
  }
})

test('B11-07 three more syncs do not copy conflicts or overwrite the common digest', async (t) => {
  const { root, a, b } = await pair(t)
  const src = path.join(root, 'left'),
    dst = path.join(root, 'right')
  fs.mkdirSync(src)
  fs.mkdirSync(dst)
  const A = (op) => manageShare(a, { pin: b.keys.pin, folder: src, op })
  const B = (op) => manageShare(b, { pin: a.keys.pin, folder: dst, op })
  const sync = async (fn) => {
    await fn('preview')
    await fn('apply')
  }
  await A('select')
  await B('select')
  const x = path.join(src, 'a.txt'),
    y = path.join(dst, 'a.txt')
  fs.writeFileSync(x, 'common')
  await sync(B)
  await sync(A)
  fs.writeFileSync(x, 'left')
  fs.writeFileSync(y, 'right')
  await sync(B)
  assert.equal(b.one('SELECT hash FROM sync WHERE path=?', 'a.txt').hash, hashBytes('common'))
  await sync(A)
  let blocks = 0
  for (const peer of [a, b]) {
    const request = peer.call.bind(peer)
    peer.call = (...args) => {
      if (args[1] === 'block') blocks++
      return request(...args)
    }
  }
  for (let i = 0; i < 3; i++) {
    for (const fn of [A, B]) {
      assert.deepEqual((await fn('preview')).items, ['≠ a.txt'])
      await fn('apply')
    }
  }
  assert.equal(blocks, 0)
  for (const folder of [src, dst]) {
    assert.deepEqual(
      fs
        .readdirSync(folder)
        .map((n) => fs.readFileSync(path.join(folder, n), 'utf8'))
        .sort(),
      ['left', 'right'],
    )
  }
  assert.equal(fs.readFileSync(x, 'utf8'), 'left')
  assert.equal(fs.readFileSync(y, 'utf8'), 'right')
})

test('F08 a mobile folder proposal needs two permissions, review and an unchanged two-way share', async (t) => {
  const { root, a, b } = await pair(t)
  const folder = path.join(root, 'review')
  fs.mkdirSync(folder)
  const pin = a.keys.pin
  const manage = (op) => manageShare(b, { pin, folder, op })
  await manage('select')
  b.autoAccept(pin, true)
  const manifest = await a.call(b.keys.pin, 'manifest')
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
  const offer = (extra) => a.call(b.keys.pin, 'folderOffer', { ...proposal, ...extra })
  await assert.rejects(offer({ relative: '../Lecture.txt' }), /INVALID|DENIED|CONFLICT/)
  await assert.rejects(offer({ share: randomUUID() }), /CONFLICT|DENIED/)
  assert.equal((await offer()).status, 'pending')
  assert.equal(b.state().jobs[0].relative, 'Lecture.txt')
  b.control(proposal.id, 'accept')
  await a.call(b.keys.pin, 'chunk/' + proposal.id + '/0', data)
  assert.deepEqual(fs.readdirSync(folder), ['Lecture.txt'])
  await b.importProposal(proposal.id)
  assert.equal(fs.readFileSync(file, 'utf8'), 'desktop')
  assert.equal(fs.readFileSync(path.join(folder, 'Lecture (1).txt'), 'utf8'), 'phone')
  await assert.rejects(b.importProposal(proposal.id))
  assert.equal((await offer()).status, 'done')
  await manageShare(b, { pin, folder, op: 'select', mode: 'source' })
  await assert.rejects(offer({ id: randomUUID() }), /DENIED|CONFLICT/)
})

test('B11-01 review missing files by direction and invalidate a failed plan', async (t) => {
  const { a, b, root } = await pair(t)
  const left = path.join(root, 'one'),
    right = path.join(root, 'two')
  fs.mkdirSync(left)
  fs.mkdirSync(right)
  const src = path.join(left, 's.txt'),
    dst = path.join(right, 's.txt')
  fs.writeFileSync(src, 'same')
  await manageShare(a, { folder: left, pin: b.keys.pin, op: 'select', mode: 'source' })
  const run = (op, more = {}) => manageShare(b, { folder: right, pin: a.keys.pin, op, ...more })
  await run('select')
  await run('preview')
  await run('apply')
  fs.unlinkSync(dst)
  assert.deepEqual((await run('preview')).items, ['? s.txt'])
  await run('apply')
  assert.equal(fs.existsSync(dst), false)
  await run('preview')
  await run('apply', { restoreMissing: true })
  assert.equal(fs.readFileSync(dst, 'utf8'), 'same')
  fs.writeFileSync(src, 'different')
  await run('preview')
  fs.writeFileSync(dst, 'changed')
  await assert.rejects(run('apply'), /CONFLICT/)
  fs.writeFileSync(dst, 'same')
  await assert.rejects(run('apply'), /CONFLICT/)
  await run('select', { mode: 'receive' })
  await run('preview')
  await run('apply')
  assert.equal(fs.readFileSync(dst, 'utf8'), 'same')
  let blocks = 0
  const send = b.call.bind(b)
  b.call = async (...args) => {
    if (args[1] === 'block') blocks++
    return send(...args)
  }
  for (let n = 0; n < 3; n++) {
    assert.deepEqual((await run('preview')).items, ['✓'])
    await run('apply')
  }
  assert.equal(blocks, 0)
  const over = Array.from({ length: 256 }, (_, i) => path.join(left, String(i) + '.txt'))
  for (const name of over) fs.writeFileSync(name, '')
  await assert.rejects(run('preview'), /TOO_LARGE/)
  assert.equal(fs.readFileSync(dst, 'utf8'), 'same')
})
