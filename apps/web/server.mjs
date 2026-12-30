import https from 'node:https'
import { once } from 'node:events'
import { X509Certificate, randomBytes } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import {
  check,
  availablePath,
  validateFileName,
  protocolErrorCode,
  validateLocalPath,
} from '../../crates/core/guard.mjs'
import { sendJson, decodeJson, readBody } from '../../crates/transport/tls.mjs'
export async function startWebGateway(peer, stageUpload) {
  const host = process.env.BRIDGE_WEB_HOST
  const cert = fs.readFileSync(process.env.BRIDGE_WEB_CERT)
  const key = fs.readFileSync(process.env.BRIDGE_WEB_KEY)
  const serverCertificate = new X509Certificate(cert)
  check(
    serverCertificate.checkHost(host) &&
      serverCertificate.issuer !== serverCertificate.subject &&
      Date.parse(serverCertificate.validTo) > Date.now() &&
      Date.parse(serverCertificate.validFrom) < Date.now(),
    'IDENTITY',
  )
  check(process.env.BRIDGE_WEB_TRUSTED === 'yes', 'IDENTITY')
  const origin = 'https://' + host + ':47362'
  let ticket,
    session,
    csrf,
    expires = 0,
    scope,
    downloadPath,
    uploadInProgress = false
  function revoke() {
    ticket = session = csrf = downloadPath = scope = null
    expires = 0
  }
  function issue(requestedScope, transferId) {
    revoke()
    check(['upload', 'download', 'shortcut'].includes(requestedScope))
    if (requestedScope === 'download') {
      const transfer = peer.job(transferId, null, 'in')
      check(transfer.status === 'done' && transfer.kind === 'file')
      downloadPath = validateLocalPath(transfer.file)
      check(fs.statSync(downloadPath).size <= 32 * 1024 * 1024, 'TOO_LARGE')
    }
    scope = requestedScope
    ticket = randomBytes(32).toString('base64url')
    expires = Date.now() + 120000
    return { ticket, origin, expires }
  }
  async function handleRequest(request, response) {
    check(request.headers.host === host + ':47362', 'DENIED')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'",
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.method === 'GET' && ['/', '/client.js'].includes(request.url)) {
      response.setHeader(
        'Content-Type',
        request.url === '/' ? 'text/html; charset=utf-8' : 'text/javascript',
      )
      return response.end(
        fs.readFileSync(new URL(request.url === '/' ? 'index.html' : 'client.js', import.meta.url)),
      )
    }
    check(request.method === 'POST' && Date.now() < expires, 'EXPIRED')
    if (scope === 'shortcut') {
      check(
        request.url === '/upload' &&
          !request.headers.origin &&
          ticket &&
          request.headers.authorization === 'Bearer ' + ticket,
        'DENIED',
      )
    } else {
      check(request.headers.origin === origin, 'DENIED')
      if (request.url === '/login') {
        const login = decodeJson(await readBody(request, 256))
        check(ticket && login.token === ticket, 'DENIED')
        ticket = null
        session = randomBytes(32).toString('hex')
        csrf = randomBytes(32).toString('hex')
        response.setHeader(
          'Set-Cookie',
          '__Host-bridge=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=120',
        )
        return sendJson(response, { csrf, scope })
      }
      check(
        session &&
          request.headers.cookie?.split('; ').includes('__Host-bridge=' + session) &&
          request.headers['x-csrf'] === csrf,
        'DENIED',
      )
    }
    check(!uploadInProgress, 'BUSY')
    if (scope === 'download') {
      check(request.url === '/download')
      const downloadStream = fs.createReadStream(validateLocalPath(downloadPath))
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition':
          "attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(downloadPath)),
      })
      revoke()
      downloadStream.on('error', () => response.destroy())
      response.on('close', () => downloadStream.destroy())
      downloadStream.pipe(response)
    } else {
      check(request.url === '/upload')
      const name = validateFileName(decodeURIComponent(request.headers['x-name'] || 'Bridge.bin'))
      uploadInProgress = true
      const uploadCredential = ticket || session
      let stagedFile
      try {
        stagedFile = await stageUpload(peer, request, name, 'file', 32 * 1024 * 1024)
        check(uploadCredential === (ticket || session) && Date.now() < expires, 'EXPIRED')
        fs.linkSync(stagedFile, availablePath(peer.inbox, name))
        revoke()
        sendJson(response, { saved: true })
      } finally {
        if (stagedFile) fs.unlinkSync(stagedFile)
        uploadInProgress = false
      }
    }
  }
  const server = https.createServer(
    { key, cert, minVersion: 'TLSv1.3', requestTimeout: 60000 },
    (request, response) =>
      handleRequest(request, response).catch((error) => {
        if (!response.headersSent) sendJson(response, { error: protocolErrorCode(error) }, 403)
      }),
  )
  server.maxConnections = 8
  server.listen(47362, peer.host)
  await once(server, 'listening')
  return {
    issue,
    revoke,
    close() {
      revoke()
      server.close()
      server.closeAllConnections()
    },
  }
}
