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
async function launchPeer(root, name, port = 0) {
  const profileDir = path.join(root, name)
  const child = fork(
    new URL('../tools/peer/index.mjs', import.meta.url),
    [profileDir, name, String(port)],
    {
      windowsHide: true,
    },
  )
  const [info] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => {
      throw Error('exit before ready')
    }),
  ])
  const pendingRequests = new Map()
  let nextRequestId = 0
  child.on('message', ({ idx: requestId, result, error }) => {
    const { resolve, reject } = pendingRequests.get(requestId)
    pendingRequests.delete(requestId)
    if (error) reject(Error(error))
    else resolve(result)
  })
  const run = (command, ...args) =>
    new Promise((resolve, reject) => {
      pendingRequests.set(++nextRequestId, { resolve, reject })
      child.send({ command, idx: nextRequestId, args })
    })
  return Object.assign(run, info, {
    dir: profileDir,
    child,
    stop: async () => {
      if (child.exitCode === null && !child.signalCode) {
        const exited = once(child, 'exit')
        child.kill()
        await exited
      }
    },
  })
}
test('independent peers · TLS 1.3 · offline loopback', { timeout: 180000 }, async (context) => {
  let cleanup
  const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
  const desktop = await launchPeer(root, 'Masaüstü')
  context.after(() => desktop.stop())
  let tablet = await launchPeer(root, 'Tablet')
  context.after(() => tablet.stop())
  context.after(cleanup)
  assert.notEqual(desktop.pin, tablet.pin)
  const invite = await desktop('invite')
  await assert.rejects(tablet('pair', { ...invite, pin: 'a'.repeat(64) }), /IDENTITY/)
  await assert.rejects(tablet('pair', { ...invite, expires: 0 }), /EXPIRED/)
  const connected = tablet('pair', invite)
  let pending
  for (let attempt = 0; attempt < 80 && !pending; attempt++) {
    await sleep(30)
    pending = (await desktop('state')).pending[0]
  }
  assert.equal(pending.pin, tablet.pin)
  await assert.rejects(tablet('pair', invite), /INVITE/)
  await desktop('approve', pending.id, true)
  await connected
  await assert.rejects(tablet('call', desktop.pin, 'monitor'), /DENIED/)
  await desktop('permissions', tablet.pin, ['file', 'monitor'])
  const monitor = await tablet('call', desktop.pin, 'monitor')
  assert.ok(monitor.ram > 0 && monitor.diskTotal > 0)
  context.diagnostic(JSON.stringify(monitor))
  await desktop('permissions', tablet.pin, ['file'])
  await assert.rejects(tablet('call', desktop.pin, 'monitor'), /DENIED/)
  await assert.rejects(
    tablet('rawOffer', desktop.pin, {
      id: randomUUID(),
      name: '../bad',
      kind: 'file',
      size: 0,
      sha: hashBytes(''),
    }),
    /INVALID/,
  )
  async function startTransfer(sender, receiver, name, data) {
    const file = path.join(root, name)
    fs.writeFileSync(file, data)
    const transferId = await sender('queue', receiver.pin, file)
    assert.equal((await sender('send', transferId)).status, 'pending')
    return transferId
  }
  const inbox = (peer, name) => path.join(peer.dir, 'Inbox', name)
  for (const [sender, receiver, name, data] of [
    [desktop, tablet, 'Ölçü 📑.pdf', pdf('A to B')],
    [tablet, desktop, 'Dönüş.pdf', pdf('B to A')],
    [desktop, tablet, 'Ölçü 📑.pdf', pdf('No overwrite')],
    [tablet, desktop, 'boş.txt', Buffer.alloc(0)],
  ]) {
    const transferId = await startTransfer(sender, receiver, name, data)
    await receiver('control', transferId, 'accept')
    const done = await sender('send', transferId)
    const target = done.sha === hashBytes(pdf('No overwrite')) ? 'Ölçü 📑 (1).pdf' : name
    assert.deepEqual(fs.readFileSync(inbox(receiver, target)), data)
    assert.equal(done.sha, hashBytes(data))
    const replay = await sender('rawOffer', receiver.pin, {
      id: transferId,
      kind: 'file',
      name,
      size: data.length,
      sha: hashBytes(data),
    })
    assert.equal(replay.status, 'done')
    context.diagnostic(
      `${sender.dir.split(path.sep).pop()} → ${target} ${data.length} B sha256 ${done.sha}`,
    )
  }
  for (const action of ['denied', 'cancelled']) {
    const transferId = await startTransfer(desktop, tablet, 'ret.pdf', pdf('ret'))
    await tablet('control', transferId, action)
    assert.equal((await desktop('send', transferId)).status, action)
    assert.ok(!fs.existsSync(inbox(tablet, 'ret.pdf')))
  }
  const wrong = await startTransfer(desktop, tablet, 'wrong.pdf', pdf('wrong'))
  await tablet('control', wrong, 'accept')
  await assert.rejects(desktop('chunk', wrong, 0, true), /INTEGRITY/)
  assert.ok(!fs.existsSync(inbox(tablet, 'wrong.pdf')))
  await tablet('control', wrong, 'cancelled')
  const size = process.env.BRIDGE_LARGE === '1' ? 1024 ** 3 : 8 * 1024 * 1024 + 43
  const file = path.join(root, 'devam.bin')
  const disk = fs.statfsSync(root)
  assert.ok(disk.bavail * disk.bsize > size * 2 + 32 * 1024 * 1024, 'insufficient free space')
  for (let offset = 0; offset < size; offset += protocol.chunk)
    fs.appendFileSync(file, randomBytes(Math.min(protocol.chunk, size - offset)))
  const transferId = await desktop('queue', tablet.pin, file)
  const capability = await desktop('send', transferId)
  assert.equal(capability.batch, protocol.batch)
  await tablet('control', transferId, 'accept')
  const resumeOffset = Math.floor(size / 2 / protocol.chunk) * protocol.chunk
  const startedAt = performance.now()
  const chunkSize = resumeOffset % capability.batch === 0 ? capability.batch : protocol.chunk
  for (let offset = 0; offset < resumeOffset; offset += chunkSize) {
    const response = await desktop('chunk', transferId, offset, false, chunkSize)
    assert.equal(response.offset, offset + chunkSize)
  }
  const firstReceiver = await tablet('memory')
  await tablet.stop()
  const previousTablet = tablet
  tablet = await launchPeer(root, 'Tablet', previousTablet.port)
  assert.equal(previousTablet.pin, tablet.pin)
  assert.equal(
    (await tablet('state')).jobs.find((transfer) => transfer.id === transferId).offset,
    resumeOffset,
  )
  const result = await desktop('send', transferId)
  assert.equal(result.sent, size - resumeOffset)
  const receiverHash = await hashFile(inbox(tablet, 'devam.bin'))
  const sourceHash = await hashFile(file)
  assert.equal(receiverHash, sourceHash)
  assert.equal(result.sha, sourceHash)
  context.diagnostic(
    JSON.stringify({
      sourceHash,
      receiverHash,
      blockBytes: chunkSize,
      senderPeakRSS: await desktop('memory'),
      firstReceiverPeakRSS: firstReceiver,
      restartedReceiverPeakRSS: await tablet('memory'),
    }),
  )
  context.diagnostic(
    `resume ${resumeOffset}+${result.sent}=${size} B, ${Math.round(performance.now() - startedAt)} ms incl. crash/restart, SHA256 ${result.sha}`,
  )
  await tablet('forget', desktop.pin)
  await assert.rejects(desktop('call', tablet.pin, 'hello'), /DENIED/)
  assert.deepEqual(fs.readFileSync(inbox(tablet, 'Ölçü 📑.pdf')), pdf('A to B'))
  context.diagnostic('Revoked peer denied, previous PDF unchanged')
  await desktop.stop()
  await tablet.stop()
})
