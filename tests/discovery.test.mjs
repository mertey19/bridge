import test from 'node:test'
import assert from 'node:assert/strict'
import packet from 'dns-packet'
import { announcement, discover } from '../crates/transport/discovery.mjs'
test('Bonjour announcement contains only discovery metadata', () => {
  const peer = {
    keys: { pin: '1'.repeat(64) },
    host: '192.168.1.10',
    port: 47361,
    name: 'Secret Name',
    invitation: { token: 'not-to-be-disclosed' },
  }
  const bytes = announcement(peer)
  assert.equal(bytes.includes('Secret Name'), false)
  assert.equal(bytes.includes(peer.invitation.token), false)
  const wire = packet.decode(bytes)
  assert.equal(wire.answers[1].data.port, peer.port)
  assert.equal(wire.answers[2].data, peer.host)
  assert.equal(discover({ ...peer, host: '127.0.0.1' }), undefined)
})
