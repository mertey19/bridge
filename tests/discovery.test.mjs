import test from 'node:test'
import assert from 'node:assert/strict'
import packet from 'dns-packet'
import { announcement, discover } from '../crates/transport/discovery.mjs'
test('Bonjour announcement contains only discovery metadata', () => {
  const p = {
    keys: { pin: '1'.repeat(64) },
    host: '192.168.1.10',
    port: 47361,
    name: 'Secret Name',
    invitation: { token: 'not-to-be-disclosed' },
  }
  const bytes = announcement(p)
  assert.equal(bytes.includes('Secret Name'), false)
  assert.equal(bytes.includes(p.invitation.token), false)
  const wire = packet.decode(bytes)
  assert.equal(wire.answers[1].data.port, p.port)
  assert.equal(wire.answers[2].data, p.host)
  assert.equal(discover({ ...p, host: '127.0.0.1' }), undefined)
})
