import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import path from 'node:path'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'

test('Windows control helper · local approval, heartbeat loss, stale session and revocation', async (context) => {
  let cleanup
  const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
  const host = await new BridgePeer(path.join(root, 'host'), 'Windows').open()
  const client = await new BridgePeer(path.join(root, 'client'), 'Bridge test').open()
  context.after(() => {
    host.close()
    client.close()
    cleanup()
  })
  host.addPeer(client.invite())
  client.addPeer(host.invite())
  const pin = client.keys.pin
  const sendInput = (session, operation = 'heartbeat', commandId = randomUUID()) =>
    client.call(host.keys.pin, 'input', { id: commandId, op: operation, session, at: Date.now() })
  await assert.rejects(sendInput(null, 'request'), /DENIED/)
  host.permissions(pin, ['input'])
  async function beginSession() {
    const session = randomUUID()
    assert.equal((await sendInput(null, 'request', session)).status, 'pending')
    await assert.rejects(sendInput(session, 'tap'), /DENIED/)
    host.decideControl(session, true)
    for (let attempt = 0; attempt < 50 && host.controlState?.status !== 'active'; attempt++)
      await delay(100)
    assert.equal(host.controlState?.status, 'active')
    assert.equal((await sendInput(session)).status, 'active')
    return session
  }
  const firstSession = await beginSession()
  await delay(4000)
  assert.ok(!host.controlState)
  await assert.rejects(sendInput(firstSession), /DENIED/)
  const secondSession = await beginSession()
  await assert.rejects(sendInput(firstSession), /DENIED/)
  host.permissions(pin, [])
  await assert.rejects(sendInput(secondSession), /DENIED/)
  assert.ok(!host.controlState)
  await delay(400)
})
