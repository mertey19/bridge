import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import selfsigned from 'selfsigned'
import { workspace } from './support.mjs'
import { startWebGateway } from '../apps/web/server.mjs'
import { stageUpload } from '../apps/desktop/server.mjs'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { readBody } from '../crates/transport/tls.mjs'

test('trusted HTTPS · isolated CA, CSRF, cookie, revocation and upload-only shortcut', async (context) => {
  let cleanup
  const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
  const peer = await new BridgePeer(path.join(root, 'Peer'), 'Web test').open()
  let web
  context.after(() => {
    web?.close()
    peer.close()
    cleanup()
  })
  const ca = await selfsigned.generate([{ name: 'commonName', value: 'test CA' }], {
    keyType: 'ec',
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: true },
      { name: 'keyUsage', keyCertSign: true },
    ],
  })
  const host = 'localhost'
  const site = await selfsigned.generate([{ name: 'commonName', value: host }], {
    keyType: 'ec',
    algorithm: 'sha256',
    ca: { cert: ca.cert, key: ca.private },
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: host }] },
    ],
  })
  process.env.BRIDGE_WEB_KEY = path.join(root, 'key.pem')
  process.env.BRIDGE_WEB_CERT = path.join(root, 'cert.pem')
  fs.writeFileSync(process.env.BRIDGE_WEB_CERT, site.cert)
  fs.writeFileSync(process.env.BRIDGE_WEB_KEY, site.private)
  process.env.BRIDGE_WEB_HOST = 'wrong.local'
  process.env.BRIDGE_WEB_TRUSTED = 'yes'
  await assert.rejects(startWebGateway(peer, stageUpload), /IDENTITY/)
  process.env.BRIDGE_WEB_HOST = host
  web = await startWebGateway(peer, stageUpload)
  const post = (route, data, headers = {}) =>
    new Promise((resolve, reject) => {
      const request = https.request(
        {
          host: '127.0.0.1',
          port: 47362,
          servername: host,
          ca: ca.cert,
          method: 'POST',
          path: route,
          headers: { Host: host + ':47362', 'Content-Length': Buffer.byteLength(data), ...headers },
        },
        async (response) => {
          const result = await readBody(response)
          resolve({
            code: response.statusCode,
            cookie: response.headers['set-cookie']?.[0],
            data: JSON.parse(result),
          })
        },
      )
      request.on('error', reject)
      request.end(data)
    })
  const { origin, ticket } = web.issue('upload')
  const token = JSON.stringify({ token: ticket })
  assert.equal((await post('/login', token, { origin: 'https://example.com' })).code, 403)
  const auth = await post('/login', token, { origin })
  assert.equal(auth.code, 200)
  assert.match(auth.cookie, /HttpOnly; SameSite=Strict/)
  assert.equal((await post('/login', token, { origin })).code, 403)
  const headers = { origin, cookie: auth.cookie.split(';')[0], 'X-Name': 'Web.txt' }
  assert.equal((await post('/upload', 'test', headers)).code, 403)
  headers['X-CSRF'] = auth.data.csrf
  assert.equal((await post('/upload', 'test', headers)).code, 200)
  assert.equal(fs.readFileSync(path.join(peer.inbox, 'Web.txt'), 'utf8'), 'test')
  assert.equal((await post('/upload', 'test', headers)).code, 403)
  const shortcut = () => ({ authorization: 'Bearer ' + web.issue('shortcut').ticket })
  const first = shortcut()
  assert.equal((await post('/download', '', first)).code, 403)
  web.revoke()
  assert.equal((await post('/upload', 'data', first)).code, 403)
  assert.equal((await post('/upload', 'data', shortcut())).code, 200)
  assert.equal(fs.readFileSync(path.join(peer.inbox, 'Bridge.bin'), 'utf8'), 'data')
})
