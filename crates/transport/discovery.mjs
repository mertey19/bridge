import dgram from 'node:dgram'
import packet from 'dns-packet'
import { isPrivateAddress } from '../core/guard.mjs'
const service = '_bridge-local._tcp.local',
  group = '224.0.0.251'
export function announcement(peer, ttl = 60) {
  const label = 'Bridge-' + peer.keys.pin.slice(0, 10),
    target = label + '.local',
    name = label + '.' + service
  return packet.encode({
    type: 'response',
    flags: packet.AUTHORITATIVE_ANSWER,
    answers: [
      { name: service, type: 'PTR', ttl, data: name },
      { name, type: 'SRV', ttl, data: { port: peer.port, target, weight: 0, priority: 0 } },
      { name: target, type: 'A', ttl, data: peer.host },
      { name, type: 'TXT', ttl, data: [Buffer.from('v=1')] },
    ],
  })
}
export function discover(peer) {
  if (peer.host === '127.0.0.1') return
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  const known = new Map()
  let timer,
    ready = false,
    last = 0
  function close() {
    ready = false
    clearInterval(timer)
    try {
      socket.close()
    } catch {
      /* already closed */
    }
  }
  function advertise() {
    if (!ready) return
    last = Date.now()
    socket.send(announcement(peer), 5353, group)
  }
  socket.on('error', close)
  socket.on('message', (data, info) => {
    if (!ready || data.length > 1500 || !isPrivateAddress(info.address) || info.port !== 5353)
      return
    try {
      const result = packet.decode(data)
      if (result.type === 'query') {
        if (Date.now() - last > 1000 && result.questions.some((q) => q.name === service))
          advertise()
        return
      }
      for (const rr of result.answers) {
        if (rr.type !== 'SRV' || !rr.ttl || !rr.name.endsWith('.' + service) || rr.data.port < 1)
          continue
        const label = rr.name.split('.')[0]
        if (
          !/^Bridge-[a-f0-9]{10}$/.test(label) ||
          label === 'Bridge-' + peer.keys.pin.slice(0, 10)
        )
          continue
        const identity = label + '@' + info.address + ':' + rr.data.port
        if (known.size < 32 || known.has(identity))
          known.set(identity, { label, host: info.address, port: rr.data.port, at: Date.now() })
      }
    } catch {
      // Ignore malformed announcements without dropping the multicast listener.
    }
  })
  socket.bind(5353, peer.host, () => {
    try {
      socket.setMulticastInterface(peer.host)
      socket.setMulticastTTL(255)
      socket.addMembership(group, peer.host)
      ready = true
      advertise()
      const query = () =>
        socket.send(
          packet.encode({ type: 'query', questions: [{ type: 'PTR', name: service }] }),
          5353,
          group,
        )
      query()
      timer = setInterval(() => {
        advertise()
        query()
      }, 30000)
    } catch {
      close()
    }
  })
  return {
    close,
    list() {
      for (const [id, r] of known) if (Date.now() - r.at > 65000) known.delete(id)
      return { ready, items: [...known.values()] }
    },
  }
}
