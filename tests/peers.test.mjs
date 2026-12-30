import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { protocol, hashBytes, hashFile } from '../crates/core/guard.mjs'
import { pdf, workspace } from './support.mjs'
async function launch(root, name, port = 0) {
  const dir = path.join(root, name)
  const child = fork(new URL('../tools/peer/index.mjs', import.meta.url), [dir, name, String(port)], {
    windowsHide: true,
  })
  const [info] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => {
      throw Error('exit before ready')
    }),
  ])
  const jobs = new Map()
  let idx = 0
  child.on('message', ({ idx, result, error }) => {
    const { resolve, reject } = jobs.get(idx)
    jobs.delete(idx)
    if (error) reject(Error(error))
    else resolve(result)
  })
  const run = (command, ...args) =>
    new Promise((resolve, reject) => {
      jobs.set(++idx, { resolve, reject })
      child.send({ command, idx, args })
    })
  return Object.assign(run, info, {
    dir,
    child,
    stop: async () => {
      if (child.exitCode === null && !child.signalCode) {
        const end = once(child, 'exit')
        child.kill()
        await end
      }
    },
  })
}
test('independent peers · TLS 1.3 · offline loopback', { timeout: 180000 }, async (t) => {
  let cleanup
  const root = workspace({ after: (f) => (cleanup = f) })
  const a = await launch(root, 'Masaüstü')
  t.after(() => a.stop())
  let b = await launch(root, 'Tablet')
  t.after(() => b.stop())
  t.after(cleanup)
  assert.notEqual(a.pin, b.pin)
  const invite = await a('invite')
  await assert.rejects(b('pair', { ...invite, pin: 'a'.repeat(64) }), /IDENTITY/)
  await assert.rejects(b('pair', { ...invite, expires: 0 }), /EXPIRED/)
  const connected = b('pair', invite)
  let pending
  for (let i = 0; i < 80 && !pending; i++) {
    await sleep(30)
    pending = (await a('state')).pending[0]
  }
  assert.equal(pending.pin, b.pin)
  await assert.rejects(b('pair', invite), /INVITE/)
  await a('approve', pending.id, true)
  await connected
  await assert.rejects(b('call', a.pin, 'monitor'), /DENIED/)
  await a('permissions', b.pin, ['file', 'monitor'])
  const monitor = await b('call', a.pin, 'monitor')
  assert.ok(monitor.ram > 0 && monitor.diskTotal > 0)
  t.diagnostic(JSON.stringify(monitor))
  await a('permissions', b.pin, ['file'])
  await assert.rejects(b('call', a.pin, 'monitor'), /DENIED/)
  await assert.rejects(
    b('rawOffer', a.pin, {
      id: randomUUID(),
      name: '../bad',
      kind: 'file',
      size: 0,
      sha: hashBytes(''),
    }),
    /INVALID/,
  )
  async function start(from, to, name, data) {
    const file = path.join(root, name)
    fs.writeFileSync(file, data)
    const id = await from('queue', to.pin, file)
    assert.equal((await from('send', id)).status, 'pending')
    return id
  }
  const inbox = (peer, name) => path.join(peer.dir, 'Inbox', name)
  for (const [from, to, name, data] of [
    [a, b, 'Ölçü 📑.pdf', pdf('A to B')],
    [b, a, 'Dönüş.pdf', pdf('B to A')],
    [a, b, 'Ölçü 📑.pdf', pdf('No overwrite')],
    [b, a, 'boş.txt', Buffer.alloc(0)],
  ]) {
    const id = await start(from, to, name, data)
    await to('control', id, 'accept')
    const done = await from('send', id)
    const target = done.sha === hashBytes(pdf('No overwrite')) ? 'Ölçü 📑 (1).pdf' : name
    assert.deepEqual(fs.readFileSync(inbox(to, target)), data)
    assert.equal(done.sha, hashBytes(data))
    const replay = await from('rawOffer', to.pin, {
      id,
      kind: 'file',
      name,
      size: data.length,
      sha: hashBytes(data),
    })
    assert.equal(replay.status, 'done')
    t.diagnostic(`${from.dir.split(path.sep).pop()} → ${target} ${data.length} B sha256 ${done.sha}`)
  }
  for (const action of ['denied', 'cancelled']) {
    const id = await start(a, b, 'ret.pdf', pdf('ret'))
    await b('control', id, action)
    assert.equal((await a('send', id)).status, action)
    assert.ok(!fs.existsSync(inbox(b, 'ret.pdf')))
  }
  const wrong = await start(a, b, 'wrong.pdf', pdf('wrong'))
  await b('control', wrong, 'accept')
  await assert.rejects(a('chunk', wrong, 0, true), /INTEGRITY/)
  assert.ok(!fs.existsSync(inbox(b, 'wrong.pdf')))
  await b('control', wrong, 'cancelled')
  const size = process.env.BRIDGE_LARGE === '1' ? 1024 ** 3 : 8 * 1024 * 1024 + 43
  const file = path.join(root, 'devam.bin')
  const disk = fs.statfsSync(root)
  assert.ok(disk.bavail * disk.bsize > size * 2 + 32 * 1024 * 1024, 'insufficient free space')
  for (let n = 0; n < size; n += protocol.chunk)
    fs.appendFileSync(file, randomBytes(Math.min(protocol.chunk, size - n)))
  const id = await a('queue', b.pin, file)
  const capability = await a('send', id)
  assert.equal(capability.batch, protocol.batch)
  await b('control', id, 'accept')
  const cut = Math.floor(size / 2 / protocol.chunk) * protocol.chunk
  const time = performance.now()
  const step = cut % capability.batch === 0 ? capability.batch : protocol.chunk
  for (let off = 0; off < cut; off += step) {
    const response = await a('chunk', id, off, false, step)
    assert.equal(response.offset, off + step)
  }
  const firstReceiver = await b('memory')
  await b.stop()
  const old = b
  b = await launch(root, 'Tablet', old.port)
  assert.equal(old.pin, b.pin)
  assert.equal((await b('state')).jobs.find((j) => j.id === id).offset, cut)
  const result = await a('send', id)
  assert.equal(result.sent, size - cut)
  const receiverHash = await hashFile(inbox(b, 'devam.bin'))
  const sourceHash = await hashFile(file)
  assert.equal(receiverHash, sourceHash)
  assert.equal(result.sha, sourceHash)
  t.diagnostic(
    JSON.stringify({
      sourceHash,
      receiverHash,
      blockBytes: step,
      senderPeakRSS: await a('memory'),
      firstReceiverPeakRSS: firstReceiver,
      restartedReceiverPeakRSS: await b('memory'),
    }),
  )
  t.diagnostic(
    `resume ${cut}+${result.sent}=${size} B, ${Math.round(performance.now() - time)} ms incl. crash/restart, SHA256 ${result.sha}`,
  )
  await b('forget', a.pin)
  await assert.rejects(a('call', b.pin, 'hello'), /DENIED/)
  assert.deepEqual(fs.readFileSync(inbox(b, 'Ölçü 📑.pdf')), pdf('A to B'))
  t.diagnostic('Revoked peer denied, previous PDF unchanged')
  await a.stop()
  await b.stop()
})
