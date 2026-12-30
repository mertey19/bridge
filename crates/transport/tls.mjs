import tls from 'node:tls'
import https from 'node:https'
import { certificatePin } from './identity.mjs'
import { check, endpoint, protocol } from '../core/guard.mjs'

export async function readBody(req, max = 16384) {
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    check(size <= max, 'TOO_LARGE')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
export function decodeJson(payload) {
  try {
    return JSON.parse(payload)
  } catch {
    throw Error('INVALID')
  }
}
export function decodeMessage(payload) {
  const data = decodeJson(payload)
  check(data?.v === protocol.version, 'VERSION')
  return data
}
export function sendJson(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ v: 1, ...data }))
}
export function requestPeer(identity, peer, route, data = {}, raw = false, signal) {
  const { host, port, pin } = endpoint(peer)
  const binary = Buffer.isBuffer(data)
  const buffer = binary ? data : Buffer.from(JSON.stringify({ ...data, v: 1 }))
  // Delay the HTTP write until the authenticated TLS socket has matched the invitation.
  const agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 })
  agent.createConnection = (_opts, ready) => {
    const socket = tls.connect({
      host,
      port,
      cert: identity.cert,
      key: identity.key,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: false,
    })
    socket.setTimeout(8000, () => socket.destroy(Error('OFFLINE')))
    const fail = (e) => ready(e)
    socket.once('error', fail)
    socket.once('secureConnect', () => {
      try {
        check(certificatePin(socket) === pin, 'IDENTITY')
      } catch (e) {
        socket.destroy(e)
        return
      }
      socket.off('error', fail)
      ready(null, socket)
    })
  }
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host,
        port,
        agent,
        path: '/v1/' + route,
        method: 'POST',
        signal,
        headers: {
          'content-length': buffer.length,
          'content-type': binary ? 'application/octet-stream' : 'application/json',
        },
      },
      async (res) => {
        try {
          const responseBody = await readBody(res, protocol.chunk)
          if (raw && res.statusCode === 200) return resolve(responseBody)
          const obj = decodeJson(responseBody)
          check(obj.v === 1, 'VERSION')
          check(
            res.statusCode === 200 && !obj.error,
            protocol.errors.includes(obj.error) ? obj.error : 'DENIED',
          )
          resolve(obj)
        } catch (e) {
          reject(e)
        }
      },
    )
    req.setTimeout(route === 'pair' ? 125000 : 30000, () => req.destroy(Error('OFFLINE')))
    req.on('error', (e) => reject(protocol.errors.includes(e.message) ? e : Error('OFFLINE')))
    req.end(buffer)
  })
}
