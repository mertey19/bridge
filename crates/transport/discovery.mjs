import dgram from 'node:dgram'
import packet from 'dns-packet'
import { isPrivateAddress } from '../core/guard.mjs'
const serviceName = '_bridge-local._tcp.local',
  multicastGroup = '224.0.0.251'
export function announcement(peer, ttl = 60) {
  const label = 'Bridge-' + peer.keys.pin.slice(0, 10),
    target = label + '.local',
    name = label + '.' + serviceName
  return packet.encode({
    type: 'response',
    flags: packet.AUTHORITATIVE_ANSWER,
    answers: [
      { name: serviceName, type: 'PTR', ttl, data: name },
      { name, type: 'SRV', ttl, data: { port: peer.port, target, weight: 0, priority: 0 } },
      { name: target, type: 'A', ttl, data: peer.host },
      { name, type: 'TXT', ttl, data: [Buffer.from('v=1')] },
    ],
  })
}
export function discover(peer) {
  if (peer.host === '127.0.0.1') return
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
  const discoveredPeers = new Map()
  let discoveryTimer,
    ready = false,
    lastAnnouncementAt = 0
  function close() {
    ready = false
    clearInterval(discoveryTimer)
    try {
      socket.close()
    } catch {
      /* already closed */
    }
  }
  function advertise() {
    if (!ready) return
    lastAnnouncementAt = Date.now()
    socket.send(announcement(peer), 5353, multicastGroup)
  }
  socket.on('error', close)
  socket.on('message', (data, sender) => {
    if (!ready || data.length > 1500 || !isPrivateAddress(sender.address) || sender.port !== 5353)
      return
    try {
      const message = packet.decode(data)
      if (message.type === 'query') {
        if (
          Date.now() - lastAnnouncementAt > 1000 &&
          message.questions.some((question) => question.name === serviceName)
        )
          advertise()
        return
      }
      for (const record of message.answers) {
        if (
          record.type !== 'SRV' ||
          !record.ttl ||
          !record.name.endsWith('.' + serviceName) ||
          record.data.port < 1
        )
          continue
        const label = record.name.split('.')[0]
        if (
          !/^Bridge-[a-f0-9]{10}$/.test(label) ||
          label === 'Bridge-' + peer.keys.pin.slice(0, 10)
        )
          continue
        const identity = label + '@' + sender.address + ':' + record.data.port
        if (discoveredPeers.size < 32 || discoveredPeers.has(identity))
          discoveredPeers.set(identity, {
            label,
            host: sender.address,
            port: record.data.port,
            at: Date.now(),
          })
      }
    } catch {
      // Ignore malformed announcements without dropping the multicast listener.
    }
  })
  socket.bind(5353, peer.host, () => {
    try {
      socket.setMulticastInterface(peer.host)
      socket.setMulticastTTL(255)
      socket.addMembership(multicastGroup, peer.host)
      ready = true
      advertise()
      const queryPeers = () =>
        socket.send(
          packet.encode({ type: 'query', questions: [{ type: 'PTR', name: serviceName }] }),
          5353,
          multicastGroup,
        )
      queryPeers()
      discoveryTimer = setInterval(() => {
        advertise()
        queryPeers()
      }, 30000)
    } catch {
      close()
    }
  })
  return {
    close,
    list() {
      for (const [addressKey, announcement] of discoveredPeers)
        if (Date.now() - announcement.at > 65000) discoveredPeers.delete(addressKey)
      return { ready, items: [...discoveredPeers.values()] }
    },
  }
}
