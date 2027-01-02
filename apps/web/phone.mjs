import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import { BlockList } from 'node:net'
import { once } from 'node:events'
import { randomBytes, randomInt, X509Certificate } from 'node:crypto'
import { check, isPrivateAddress, protocolErrorCode } from '../../crates/core/guard.mjs'
import { readBody } from '../../crates/transport/tls.mjs'
import { controlPlayback } from '../../crates/platform/controller.mjs'
import { chunkSize, invitationKey, seal, unseal } from './phone-wire.mjs'
import { PhoneFiles } from './phone-files.mjs'

const assets = new Map([
  ['/', ['phone.html', 'text/html; charset=utf-8']],
  ['/phone.js', ['../desktop/dist/phone.js', 'text/javascript']],
  ['/phone.css', ['phone.css', 'text/css']],
  ['/icon.png', ['../desktop/dist/phone.png', 'image/png']],
  ['/app.webmanifest', ['app.webmanifest', 'application/manifest+json']],
])
const commands = {
  presentation: ['start', 'next', 'previous', 'black', 'exit', 'status'],
  media: [
    'status',
    'next',
    'previous',
    'toggle',
    'forward',
    'rewind',
    'quieter',
    'louder',
    'mute',
    'volume',
  ],
}

function subnetFor(host) {
  const adapter = Object.values(os.networkInterfaces())
    .flat()
    .find((item) => item.address === host)
  check(adapter?.cidr && isPrivateAddress(host) && !host.startsWith('169.254.'), 'OFFLINE')
  const network = new BlockList()
  network.addSubnet(host, Number(adapter.cidr.split('/')[1]))
  return network
}

function trustedSite() {
  const host = process.env.BRIDGE_WEB_HOST
  if (!host) return
  const cert = fs.readFileSync(process.env.BRIDGE_WEB_CERT)
  const site = new X509Certificate(cert)
  check(
    process.env.BRIDGE_WEB_TRUSTED === 'yes' &&
      site.checkHost(host) &&
      site.issuer !== site.subject &&
      Date.parse(site.validFrom) <= Date.now() &&
      Date.parse(site.validTo) > Date.now(),
    'IDENTITY',
  )
  return { host, cert, key: fs.readFileSync(process.env.BRIDGE_WEB_KEY) }
}

export async function startPhone(
  peer,
  host,
  { port = 47363, clock = Date.now, play = controlPlayback } = {},
) {
  const network = subnetFor(host)
  const files = new PhoneFiles(peer)
  const site = trustedSite()
  const code = randomBytes(16).toString('hex')
  let key = invitationKey(code)
  const id = randomBytes(32).toString('hex')
  let phase = 'invite',
    expires = clock() + 120000,
    lastSeen = clock(),
    sequence = 0
  let origin,
    confirmation,
    clientAddress,
    timer,
    busy = false
  let grants = { files: true, presentation: false, media: false }
  const active = () => phase !== 'closed' && clock() < expires && clock() - lastSeen < 600000
  function stop() {
    if (phase === 'closed') return
    phase = 'closed'
    key.fill(0)
    clearInterval(timer)
    server.close()
    server.closeAllConnections()
    files.clear()
  }
  function requireLive() {
    if (!active()) {
      stop()
      throw Error('EXPIRED')
    }
  }
  function requireFiles() {
    requireLive()
    check(phase === 'connected' && grants.files, 'DENIED')
  }
  function state() {
    if (!active()) {
      stop()
      return null
    }
    return {
      id,
      phase,
      expires,
      origin,
      grants,
      confirmation,
      lastSeen,
      ...(phase === 'invite' ? { code } : {}),
      ...files.forComputer(),
    }
  }
  function desktop(command) {
    requireLive()
    check(command.session === id, 'EXPIRED')
    if (command.op === 'stop') return stop()
    if (command.op === 'approve') {
      check(phase === 'pending' && command.confirmation === confirmation, 'EXPIRED')
      phase = 'connected'
      expires = clock() + 3600000
      confirmation = undefined
      return
    }
    check(phase === 'connected', 'DENIED')
    if (command.op === 'permission') {
      check(Object.hasOwn(grants, command.name) && typeof command.enabled === 'boolean')
      grants = { ...grants, [command.name]: command.enabled }
      if (!grants.files) files.clear()
      return
    }
    requireFiles()
    switch (command.op) {
      case 'review':
        return files.review(command.id, command.accept === true)
      case 'remove':
        return files.remove(command.id)
      case 'text':
        return files.toPhone(command.text)
      case 'clearText':
        files.sent = undefined
        return
      default:
        throw Error('INVALID')
    }
  }

  async function exchange(meta, data) {
    if (meta.op === 'status')
      return {
        phase,
        expires,
        grants,
        ...(phase === 'connected' && grants.files ? files.forPhone() : {}),
      }
    check(phase === 'connected', 'DENIED')
    if (meta.op === 'remote') {
      const { group, operation } = meta
      check(
        Object.hasOwn(commands, group) && grants[group] && commands[group].includes(operation),
        'DENIED',
      )
      check(Math.abs(clock() - meta.at) <= 5000, 'EXPIRED')
      const result = await play(group, operation, group === 'media' ? meta.player : undefined)
      requireLive()
      check(grants[group], 'DENIED')
      return { result }
    }
    requireFiles()
    switch (meta.op) {
      case 'begin':
        return files.begin(meta.name, meta.size)
      case 'write':
        return files.append(meta, data)
      case 'cancel':
        return files.cancel(meta.id)
      case 'read':
        return files.read(meta)
      case 'text':
        return files.fromPhone(meta.text)
      default:
        throw Error('DENIED')
    }
  }

  async function handle(request, response) {
    requireLive()
    const address = request.socket.remoteAddress
    check(network.check(address) && isPrivateAddress(address), 'DENIED')
    check(request.headers.host === new URL(origin).host, 'DENIED')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
    if (request.method === 'GET' && assets.has(request.url)) {
      const [file, mime] = assets.get(request.url)
      response.setHeader('Content-Type', mime)
      return response.end(fs.readFileSync(new URL(file, import.meta.url)))
    }
    check(
      request.method === 'POST' &&
        request.url === '/session' &&
        request.headers.origin === origin &&
        request.headers['content-type'] === 'application/octet-stream',
      'DENIED',
    )
    check(!clientAddress || clientAddress === address, 'DENIED')
    const packet = await readBody(request, chunkSize + 16500)
    requireLive()
    check(!busy && (!clientAddress || clientAddress === address), 'BUSY')
    const { meta, data } = unseal(key, packet)
    check(
      meta?.direction === 'request' && Number.isSafeInteger(meta.seq) && meta.seq > sequence,
      'DENIED',
    )
    let reply,
      responseKey = key
    busy = true
    try {
      if (phase === 'invite') {
        check(meta.op === 'join' && meta.seq === 1, 'DENIED')
        clientAddress = address
        key = randomBytes(32)
        confirmation = String(randomInt(1000000)).padStart(6, '0')
        phase = 'pending'
        expires = clock() + 120000
        reply = {
          phase,
          confirmation,
          sessionKey: key.toString('hex'),
          expires,
        }
      } else {
        try {
          reply = meta.op === 'leave' ? {} : await exchange(meta, data)
        } catch (error) {
          reply = { error: protocolErrorCode(error) }
        }
      }
      requireLive()
      lastSeen = clock()
      sequence = meta.seq
      const { data: bytes, ...details } = reply || {}
      const body = seal(
        responseKey,
        { ...details, direction: 'reply', seq: sequence, time: lastSeen },
        bytes,
      )
      if (responseKey !== key) responseKey.fill(0)
      response.setHeader('Content-Type', 'application/octet-stream')
      if (meta.op === 'leave') response.once('finish', stop)
      response.end(body)
    } finally {
      busy = false
    }
  }
  const handler = (req, res) =>
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(403, { 'Cache-Control': 'no-store' })
      res.end()
    })
  const options = {
    requestTimeout: 30000,
    headersTimeout: 10000,
    maxHeaderSize: 8192,
  }
  const server = site
    ? https.createServer(
        { ...options, key: site.key, cert: site.cert, minVersion: 'TLSv1.3' },
        handler,
      )
    : http.createServer(options, handler)
  server.maxConnections = 12
  server.listen(port, host)
  await once(server, 'listening')
  origin = (site ? 'https://' + site.host : 'http://' + host) + ':' + server.address().port
  timer = setInterval(() => {
    if (!active()) stop()
  }, 1000)
  timer.unref()
  return {
    id,
    state,
    desktop,
    stop,
    requireFiles,
    offer(file, name, size) {
      requireFiles()
      return files.offer(file, name, size)
    },
  }
}
