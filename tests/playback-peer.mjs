import { BridgePeer } from '../crates/transport/peer.mjs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { workspace } from './support.mjs'
import path from 'node:path'

const mode = process.argv[2]
assert.ok(['presentation', 'media'].includes(mode))
let cleanup
const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
const receiver = await new BridgePeer(path.join(root, 'host'), 'Desktop').open()
const sender = await new BridgePeer(path.join(root, 'remote'), 'Bridge acceptance').open()
const requests = createInterface({ input: process.stdin })
try {
  receiver.addPeer(sender.invite())
  sender.addPeer(receiver.invite())
  const send = (operation, commandId = randomUUID(), timestamp = Date.now()) =>
    sender.call(receiver.keys.pin, mode, {
      id: commandId,
      op: operation,
      at: timestamp,
      ...(operation === 'laser' ? { x: 540, y: 420 } : {}),
    })
  await assert.rejects(send('status'), /DENIED/)
  receiver.permissions(sender.keys.pin, [mode])
  if (mode === 'presentation') {
    await assert.rejects(send('preview'), /DENIED/)
    receiver.permissions(sender.keys.pin, [mode, 'presenter'])
  }
  await assert.rejects(send('next', randomUUID(), Date.now() - 60000), /EXPIRED/)
  for await (const operation of requests) {
    if (operation === 'quit') break
    const commandId = randomUUID()
    try {
      const result = await send(operation, commandId)
      await assert.rejects(send(operation, commandId), /CONFLICT/)
      console.log(JSON.stringify({ ...result, replayRejected: true }))
    } catch (error) {
      console.log(JSON.stringify({ error: error.message }))
    }
  }
} finally {
  requests.close()
  sender.close()
  receiver.close()
  cleanup()
}
