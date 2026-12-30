import tls from 'node:tls'
import https from 'node:https'
import { certificatePin } from './identity.mjs'
import { check, endpoint, protocol } from '../core/guard.mjs'

export async function readBody(request, maxBytes = 16384) {
  const parts = []
  let size = 0
  for await (const part of request) {
    size += part.length
    check(size <= maxBytes, 'TOO_LARGE')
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
  const message = decodeJson(payload)
  check(message?.v === protocol.version, 'VERSION')
  return message
}
export function sendJson(response, payload, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify({ v: 1, ...payload }))
}
export function requestPeer(identity, peer, route, payload = {}, expectBinary = false, signal) {
  const { host, port, pin } = endpoint(peer)
  const isBinaryPayload = Buffer.isBuffer(payload)
  const requestBody = isBinaryPayload ? payload : Buffer.from(JSON.stringify({ ...payload, v: 1 }))
  // Delay the HTTP write until the authenticated TLS socket has matched the invitation.
  const agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 })
  agent.createConnection = (_options, onConnect) => {
    const socket = tls.connect({
      host,
      port,
      cert: identity.cert,
      key: identity.key,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: false,
    })
    socket.setTimeout(8000, () => socket.destroy(Error('OFFLINE')))
    const onSocketError = (error) => onConnect(error)
    socket.once('error', onSocketError)
    socket.once('secureConnect', () => {
      try {
        check(certificatePin(socket) === pin, 'IDENTITY')
      } catch (error) {
        socket.destroy(error)
        return
      }
      socket.off('error', onSocketError)
      onConnect(null, socket)
    })
  }
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host,
        port,
        agent,
        path: '/v1/' + route,
        method: 'POST',
        signal,
        headers: {
          'content-length': requestBody.length,
          'content-type': isBinaryPayload ? 'application/octet-stream' : 'application/json',
        },
      },
      async (response) => {
        try {
          const responseBody = await readBody(response, protocol.chunk)
          if (expectBinary && response.statusCode === 200) return resolve(responseBody)
          const reply = decodeJson(responseBody)
          check(reply.v === 1, 'VERSION')
          check(
            response.statusCode === 200 && !reply.error,
            protocol.errors.includes(reply.error) ? reply.error : 'DENIED',
          )
          resolve(reply)
        } catch (error) {
          reject(error)
        }
      },
    )
    request.setTimeout(route === 'pair' ? 125000 : 30000, () => request.destroy(Error('OFFLINE')))
    request.on('error', (error) =>
      reject(protocol.errors.includes(error.message) ? error : Error('OFFLINE')),
    )
    request.end(requestBody)
  })
}
