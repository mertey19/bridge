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
export async function startWebGateway(peer, stage) {
  const host = process.env.BRIDGE_WEB_HOST
  const cert = fs.readFileSync(process.env.BRIDGE_WEB_CERT)
  const key = fs.readFileSync(process.env.BRIDGE_WEB_KEY)
  const leaf = new X509Certificate(cert)
  check(
    leaf.checkHost(host) &&
      leaf.issuer !== leaf.subject &&
      Date.parse(leaf.validTo) > Date.now() &&
      Date.parse(leaf.validFrom) < Date.now(),
    'IDENTITY',
  )
  check(process.env.BRIDGE_WEB_TRUSTED === 'yes', 'IDENTITY')
  const origin = 'https://' + host + ':47362'
  let ticket,
    session,
    csrf,
    expires = 0,
    scope,
    file,
    busy = false
  function revoke() {
    ticket = session = csrf = file = scope = null
    expires = 0
  }
  function issue(type, id) {
    revoke()
    check(['upload', 'download', 'shortcut'].includes(type))
    if (type === 'download') {
      const j = peer.job(id, null, 'in')
      check(j.status === 'done' && j.kind === 'file')
      file = validateLocalPath(j.file)
      check(fs.statSync(file).size <= 32 * 1024 * 1024, 'TOO_LARGE')
    }
    scope = type
    ticket = randomBytes(32).toString('base64url')
    expires = Date.now() + 120000
    return { ticket, origin, expires }
  }
  async function handle(req, res) {
    check(req.headers.host === host + ':47362', 'DENIED')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (req.method === 'GET' && ['/', '/client.js'].includes(req.url)) {
      res.setHeader('Content-Type', req.url === '/' ? 'text/html; charset=utf-8' : 'text/javascript')
      return res.end(
        fs.readFileSync(new URL(req.url === '/' ? 'index.html' : 'client.js', import.meta.url)),
      )
    }
    check(req.method === 'POST' && Date.now() < expires, 'EXPIRED')
    if (scope === 'shortcut') {
      check(
        req.url === '/upload' &&
          !req.headers.origin &&
          ticket &&
          req.headers.authorization === 'Bearer ' + ticket,
        'DENIED',
      )
    } else {
      check(req.headers.origin === origin, 'DENIED')
      if (req.url === '/login') {
        const m = decodeJson(await readBody(req, 256))
        check(ticket && m.token === ticket, 'DENIED')
        ticket = null
        session = randomBytes(32).toString('hex')
        csrf = randomBytes(32).toString('hex')
        res.setHeader(
          'Set-Cookie',
          '__Host-bridge=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=120',
        )
        return sendJson(res, { csrf, scope })
      }
      check(
        session &&
          req.headers.cookie?.split('; ').includes('__Host-bridge=' + session) &&
          req.headers['x-csrf'] === csrf,
        'DENIED',
      )
    }
    check(!busy, 'BUSY')
    if (scope === 'download') {
      check(req.url === '/download')
      const source = fs.createReadStream(validateLocalPath(file))
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(file)),
      })
      revoke()
      source.on('error', () => res.destroy())
      res.on('close', () => source.destroy())
      source.pipe(res)
    } else {
      check(req.url === '/upload')
      const name = validateFileName(decodeURIComponent(req.headers['x-name'] || 'Bridge.bin'))
      busy = true
      const auth = ticket || session
      let tmp
      try {
        tmp = await stage(peer, req, name, 'file', 32 * 1024 * 1024)
        check(auth === (ticket || session) && Date.now() < expires, 'EXPIRED')
        fs.linkSync(tmp, availablePath(peer.inbox, name))
        revoke()
        sendJson(res, { saved: true })
      } finally {
        if (tmp) fs.unlinkSync(tmp)
        busy = false
      }
    }
  }
  const server = https.createServer(
    { key, cert, minVersion: 'TLSv1.3', requestTimeout: 60000 },
    (req, res) =>
      handle(req, res).catch((e) => {
        if (!res.headersSent) sendJson(res, { error: protocolErrorCode(e) }, 403)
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
