import { BridgePeer } from '../../crates/transport/peer.mjs'
import { protocolErrorCode, validateOffer, protocol } from '../../crates/core/guard.mjs'
import { requestPeer } from '../../crates/transport/tls.mjs'
// Keep test commands on the parent IPC channel, separate from the TLS listener.
if (!process.send) throw Error('npm run test:peers')
const peer = await new BridgePeer(process.argv[2], process.argv[3]).open(
  '127.0.0.1',
  Number(process.argv[4]),
)
const commands = {
  invite: () => peer.invite(),
  pair: (invitation) => peer.pair(invitation),
  state: () => peer.state(),
  memory: () => process.resourceUsage().maxRSS * 1024,
  approve: (...args) => peer.approve(...args),
  queue: (...args) => peer.queue(...args),
  send: (transferId) => peer.send(transferId),
  control: (...args) => peer.control(...args),
  call: (...args) => peer.call(...args),
  forget: (pin) => peer.forget(pin),
  permissions: (...args) => peer.permissions(...args),
  chunk: (transferId, offset, corruptChunk = false, size = protocol.chunk) => {
    const transfer = peer.job(transferId)
    return peer.call(
      transfer.pin,
      'chunk/' + transferId + '/' + offset,
      corruptChunk
        ? Buffer.alloc(Math.min(protocol.chunk, transfer.size - offset))
        : peer.read(transfer, offset, size),
    )
  },
  rawOffer: (pin, offer) => peer.call(pin, 'offer', offer),
  close: () => {
    peer.close()
    process.disconnect()
  },
}
process.on('message', async ({ idx: requestId, command, args: parameters }) => {
  try {
    const result = await commands[command](...parameters)
    if (process.connected) process.send({ idx: requestId, result })
  } catch (error) {
    if (process.connected) process.send({ idx: requestId, error: protocolErrorCode(error) })
  }
})
process.send({ ready: true, port: peer.port, pin: peer.keys.pin })
