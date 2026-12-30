import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import path from 'node:path'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'

test('Windows control helper · local approval, heartbeat loss, stale session and revocation', async (t) => {
  let clean
  const root = workspace({ after: (f) => (clean = f) })
  const host = await new BridgePeer(path.join(root, 'host'), 'Windows').open()
  const client = await new BridgePeer(path.join(root, 'client'), 'Bridge test').open()
  t.after(() => {
    host.close()
    client.close()
    clean()
  })
  host.addPeer(client.invite())
  client.addPeer(host.invite())
  const pin = client.keys.pin
  const call = (session, op = 'heartbeat', id = randomUUID()) =>
    client.call(host.keys.pin, 'input', { id, op, session, at: Date.now() })
  await assert.rejects(call(null, 'request'), /DENIED/)
  host.permissions(pin, ['input'])
  async function begin() {
    const session = randomUUID()
    assert.equal((await call(null, 'request', session)).status, 'pending')
    await assert.rejects(call(session, 'tap'), /DENIED/)
    host.decideControl(session, true)
    for (let i = 0; i < 50 && host.controlState?.status !== 'active'; i++) await delay(100)
    assert.equal(host.controlState?.status, 'active')
    assert.equal((await call(session)).status, 'active')
    return session
  }
  const one = await begin()
  await delay(4000)
  assert.ok(!host.controlState)
  await assert.rejects(call(one), /DENIED/)
  const two = await begin()
  await assert.rejects(call(one), /DENIED/)
  host.permissions(pin, [])
  await assert.rejects(call(two), /DENIED/)
  assert.ok(!host.controlState)
  await delay(400)
})
