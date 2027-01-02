import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { workspace } from './support.mjs'
import { startPhone } from '../apps/web/phone.mjs'
import { invitationKey, seal, unseal, chunkSize, maxFile } from '../apps/web/phone-wire.mjs'

async function session(t) {
  const root = workspace(t)
  const inbox = path.join(root, 'inbox'),
    cache = path.join(root, 'cache')
  for (const dir of [inbox, cache]) fs.mkdirSync(dir)
  let now = Date.now(),
    seq = 0
  const controls = []
  const phone = await startPhone({ inbox, cache }, '127.0.0.1', {
    port: 0,
    clock: () => now,
    play: (...args) => {
      controls.push(args)
      return { slide: 2 }
    },
  })
  t.after(() => phone.stop())
  const { origin, code, id } = phone.state()
  const key = invitationKey(code)
  let secret = key
  const post = (body, source = origin) =>
    fetch(origin + '/session', {
      method: 'POST',
      headers: { Origin: source, 'Content-Type': 'application/octet-stream' },
      body,
    })
  const pack = (op, meta = {}, data) =>
    seal(secret, { op, ...meta, direction: 'request', seq: ++seq }, data)
  async function send(op, meta, data) {
    const response = await post(pack(op, meta, data))
    assert.equal(response.status, 200)
    const reply = unseal(secret, new Uint8Array(await response.arrayBuffer()))
    assert.equal(reply.meta.seq, seq)
    assert.equal(reply.meta.direction, 'reply')
    if (reply.meta.sessionKey) secret = Buffer.from(reply.meta.sessionKey, 'hex')
    return reply
  }
  function pc(op, fields = {}) {
    return phone.desktop({ op, session: id, ...fields })
  }
  async function connect() {
    const { meta } = await send('join')
    assert.equal(phone.state().confirmation, meta.confirmation)
    pc('approve', { confirmation: meta.confirmation })
  }
  return {
    post,
    pack,
    send,
    connect,
    pc,
    phone,
    controls,
    inbox,
    cache,
    now,
    origin,
    advance(ms) {
      now += ms
    },
  }
}
test('Phone · one-use invitation, matching approval, private interface, expiry and replay', async (t) => {
  const { phone, pc, pack, post, send, origin, advance } = await session(t)
  assert.equal((await fetch(origin + '/api')).status, 403)
  const join = pack('join')
  assert.equal((await post(join, 'https://example.org')).status, 403)
  const modified = join.slice()
  modified[modified.length - 1] ^= 1
  assert.equal((await post(modified)).status, 403)
  assert.equal((await post(join)).status, 200)
  assert.equal((await post(join)).status, 403)
  assert.equal(phone.state().code, undefined)
  assert.throws(() => pc('approve', { confirmation: 'wrong' }))
  assert.throws(() => phone.desktop({ op: 'stop', session: 'old' }))
  assert.equal(phone.state().phase, 'pending')
  advance(120001)
  assert.equal(phone.state(), null)
  assert.throws(() => phone.requireFiles())
})
test('Phone · no access before approval, expiry without scan and idle disconnect', async (t) => {
  const a = await session(t)
  a.advance(120001)
  assert.equal(a.phone.state(), null)
  const b = await session(t)
  const { meta } = await b.send('join')
  assert.equal((await b.send('text', { text: 'blocked' })).meta.error, 'DENIED')
  b.pc('approve', { confirmation: meta.confirmation })
  const status = b.pack('status')
  assert.equal((await b.post(status)).status, 200)
  assert.equal((await b.post(status)).status, 403)
  b.advance(600001)
  assert.equal(b.phone.state(), null)
})
test('Phone · binary chunks in both directions, consent, collision, revocation, denied paths', async (t) => {
  const { phone, pc, send, connect, cache, inbox } = await session(t)
  await connect()
  for (const name of ['../image.png', 'a/b.txt', 'NUL.txt', 'secret:stream'])
    assert.ok((await send('begin', { name, size: 5 })).meta.error)
  assert.equal((await send('begin', { name: 'x', size: maxFile + 1 })).meta.error, 'TOO_LARGE')
  const name = 'Deneme ç.mov'
  const file = randomBytes(chunkSize + 523)
  fs.writeFileSync(path.join(inbox, name), 'old')
  const {
    meta: { id },
  } = await send('begin', { name, size: file.length })
  assert.equal(
    (await send('write', { id, offset: 1 }, file.subarray(0, chunkSize))).meta.error,
    'OFFSET',
  )
  await send('write', { id, offset: 0 }, file.subarray(0, chunkSize))
  await send('write', { id, offset: chunkSize }, file.subarray(chunkSize))
  assert.equal(fs.readdirSync(inbox).length, 1)
  assert.equal(phone.state().incoming[0].name, name)
  pc('review', { id, accept: true })
  assert.deepEqual(fs.readFileSync(path.join(inbox, 'Deneme ç (1).mov')), file)
  assert.throws(() => pc('review', { id, accept: true }))
  const source = path.join(cache, 'out')
  fs.writeFileSync(source, file)
  const offer = phone.offer(source, name, file.length)
  const first = await send('read', { ...offer, offset: 0 })
  const second = await send('read', { ...offer, offset: chunkSize })
  assert.deepEqual(Buffer.concat([first.data, second.data]), file)
  assert.equal((await send('begin', { name: 'small.txt', size: 1 })).meta.error, undefined)
  pc('permission', { name: 'files', enabled: false })
  assert.equal((await send('read', { ...offer, offset: 0 })).meta.error, 'DENIED')
  assert.deepEqual(fs.readdirSync(cache), [])
  assert.equal(fs.readFileSync(path.join(inbox, name), 'utf8'), 'old')
})
test('Phone · text, links, scoped remote buttons and stale requests', async (t) => {
  const { phone, send, connect, pc, controls, now } = await session(t)
  await connect()
  pc('text', { text: 'Merhaba ✓' })
  assert.equal((await send('status')).meta.message.text, 'Merhaba ✓')
  await send('text', { text: 'https://example.com' })
  assert.equal(phone.state().received.link, 'https://example.com/')
  assert.ok((await send('text', { text: 'https://abc:password@example.com' })).meta.error)
  function remote(group, operation, at = now) {
    return send('remote', { group, operation, at })
  }
  assert.equal((await remote('presentation', 'start')).meta.error, 'DENIED')
  pc('permission', { name: 'presentation', enabled: true })
  assert.equal((await remote('presentation', 'next')).meta.result.slide, 2)
  assert.equal((await remote('presentation', 'preview')).meta.error, 'DENIED')
  assert.equal((await remote('media', 'toggle')).meta.error, 'DENIED')
  assert.equal((await remote('input', 'next')).meta.error, 'DENIED')
  pc('permission', { name: 'media', enabled: true })
  assert.equal((await remote('media', 'toggle', now - 10000)).meta.error, 'EXPIRED')
  await remote('media', 'toggle')
  assert.deepEqual(
    controls.map(([group, op]) => [group, op]),
    [
      ['presentation', 'next'],
      ['media', 'toggle'],
    ],
  )
  pc('stop')
  assert.equal(phone.state(), null)
})
