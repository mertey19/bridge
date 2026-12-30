import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function fixture(t) {
  let cleanup
  const root = workspace({ after: fn => { cleanup = fn } })
  let a, b
  t.after(() => { b?.close(); a?.close(); cleanup() })
  a = await new BridgePeer(path.join(root, 'A'), 'A').open()
  b = await new BridgePeer(path.join(root, 'B'), 'B').open()
  const ap = a.keys.pin, bp = b.keys.pin
  a.addPeer(b.invite())
  b.addPeer(a.invite())
  a.permissions(bp, ['file', 'folder'])
  b.permissions(ap, ['file', 'folder'])
  const src = path.join(root, 'src'), dst = path.join(root, 'dst')
  fs.mkdirSync(src)
  fs.mkdirSync(dst)
  const run = op => manageShare(b, {pin: ap, folder: dst, mode: 'receive', op})
  await manageShare(a, {pin: bp, folder: src, mode: 'source', op: 'select'})
  await run('select')
  const x = path.join(src, 'Ders.txt'), y = path.join(dst, 'Ders.txt')
  const sync = async () => { await run('preview'); await run('apply') }
  fs.writeFileSync(x, 'v1')
  await sync()
  assert.equal(fs.readFileSync(y, 'utf8'), 'v1')
  return {a, b, ap, dst, x, y, run, sync}
}

test('B11-01 receive only: restore a missing local file after approval', async t => {
  const {x, y, run} = await fixture(t)
  fs.unlinkSync(y)
  const plan = await run('preview')
  assert.ok(plan.items.some(s => s.includes('Ders.txt')), JSON.stringify(plan))
  assert.equal(fs.existsSync(y), false)
  await run('apply')
  assert.equal(fs.readFileSync(y, 'utf8'), 'v1')
  assert.equal(fs.readFileSync(x, 'utf8'), 'v1')
  assert.deepEqual((await run('preview')).items, ['✓'])
})

test('B11-02 restore old local version after reselecting the folder', async t => {
  const {b, ap, dst, x, y, run, sync} = await fixture(t)
  fs.writeFileSync(x, 'v2')
  await sync()
  assert.equal(fs.readFileSync(y, 'utf8'), 'v2')
  b.permissions(ap, ['file'])
  b.permissions(ap, ['file', 'folder'])
  await run('select')
  await run('undo')
  assert.equal(fs.readFileSync(y, 'utf8'), 'v2')
  const copies = fs.readdirSync(dst).filter(n => n.startsWith('Ders') && n.endsWith('.txt'))
  assert.deepEqual(copies.map(n => fs.readFileSync(path.join(dst, n), 'utf8')).sort(), ['v1','v2'])
})

test('B11-03 receiver keeps denial final, a new offer needs fresh approval', async t => {
  const {a, b, ap} = await fixture(t)
  const offer = {id: randomUUID(), kind:'file', name:'Ek.pdf', size:4, sha:hashBytes('abcd')}
  const send = id => b.call(ap, 'offer', {...offer, id})
  assert.equal((await send(offer.id)).status, 'pending')
  a.control(offer.id, 'denied')
  assert.equal((await send(offer.id)).status, 'denied')
  assert.equal((await send(randomUUID())).status, 'pending')
})
