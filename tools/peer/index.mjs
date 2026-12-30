import { BridgePeer } from '../../crates/transport/peer.mjs'
import { protocolErrorCode, validateOffer, protocol } from '../../crates/core/guard.mjs'
import { requestPeer } from '../../crates/transport/tls.mjs'
// Keep test commands on the parent IPC channel, separate from the TLS listener.
if (!process.send) throw Error('npm run test:peers')
const p = await new BridgePeer(process.argv[2], process.argv[3]).open(
  '127.0.0.1',
  Number(process.argv[4]),
)
const commands = {
  invite: () => p.invite(),
  pair: (i) => p.pair(i),
  state: () => p.state(),
  memory: () => process.resourceUsage().maxRSS * 1024,
  approve: (...a) => p.approve(...a),
  queue: (...a) => p.queue(...a),
  send: (id) => p.send(id),
  control: (...a) => p.control(...a),
  call: (...a) => p.call(...a),
  forget: (pin) => p.forget(pin),
  permissions: (...a) => p.permissions(...a),
  chunk: (id, offset, wrong = false, size = protocol.chunk) => {
    const j = p.job(id)
    return p.call(
      j.pin,
      'chunk/' + id + '/' + offset,
      wrong ? Buffer.alloc(Math.min(protocol.chunk, j.size - offset)) : p.read(j, offset, size),
    )
  },
  rawOffer: (pin, m) => p.call(pin, 'offer', m),
  close: () => {
    p.close()
    process.disconnect()
  },
}
process.on('message', async ({ idx, command, args }) => {
  try {
    const result = await commands[command](...args)
    if (process.connected) process.send({ idx, result })
  } catch (e) {
    if (process.connected) process.send({ idx, error: protocolErrorCode(e) })
  }
})
process.send({ ready: true, port: p.port, pin: p.keys.pin })
