import { recoveryList, restoreBackup, inspectBackup } from '../../crates/core/recovery.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { BridgePeer, addresses } from '../../crates/transport/peer.mjs'
import { readBody, sendJson, decodeJson } from '../../crates/transport/tls.mjs'
import {
  availablePath,
  validateFileName,
  check,
  protocolErrorCode,
  parseWebLink,
  protocol,
  validateLocalPath,
} from '../../crates/core/guard.mjs'
import { openItem, clipboard } from '../../crates/platform/content.mjs'
import { stopControls } from '../../crates/platform/actions.mjs'
import { manageShare } from '../../crates/core/sync.mjs'
import { startWebGateway } from '../web/server.mjs'
import { discover } from '../../crates/transport/discovery.mjs'

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/app.css': ['app.css', 'text/css'],
  '/bridge.svg': ['bridge.svg', 'image/svg+xml'],
}
const root = path.resolve(
  process.env.BRIDGE_PROFILE_DIR ||
    path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'Library', 'Application Support'),
      'BridgeLocal',
    ),
)
export async function stageUpload(peer, req, name, kind, limit = protocol.maxFile) {
  check(['file', 'link', 'clipboard'].includes(kind))
  const size = Number(req.headers['content-length'])
  check(Number.isSafeInteger(size) && size >= 0 && size <= limit, 'TOO_LARGE')
  if (kind === 'link') check(size <= 8192, 'TOO_LARGE')
  if (kind === 'clipboard')
    check(size <= protocol.clipboard.maxBytes && /\.(txt|png)$/i.test(name), 'TOO_LARGE')
  const disk = fs.statfsSync(peer.cache)
  check(disk.bavail * disk.bsize >= size + 16777216, 'SPACE')
  const file = path.join(
    validateLocalPath(peer.cache, true),
    randomUUID() + path.extname(validateFileName(name)),
  )
  const fd = fs.openSync(file, 'wx', 0o600)
  let received = 0
  let valid = false
  try {
    for await (const chunk of req) {
      received += chunk.length
      check(received <= size, 'TOO_LARGE')
      check(fs.writeSync(fd, chunk) === chunk.length, 'SPACE')
    }
    check(received === size)
    fs.fsyncSync(fd)
    if (kind === 'link') parseWebLink(fs.readFileSync(file, 'utf8'))
    valid = true
    return file
  } finally {
    fs.closeSync(fd)
    if (!valid) fs.unlinkSync(file)
  }
}
export async function startDesktop({
  dir = root,
  host = '127.0.0.1',
  port = 0,
  name = process.env.BRIDGE_DEVICE_NAME || os.hostname(),
  web = false,
} = {}) {
  const peer = new BridgePeer(dir, name)
  if (host === 'saved') {
    const saved = peer.setting('bind')
    host = addresses().includes(saved) ? saved : '127.0.0.1'
  }
  await peer.open(host, port)
  const companion = web ? await startWebGateway(peer, stageUpload) : null
  const discovery = process.env.BRIDGE_DISCOVERY !== '0' ? discover(peer) : null
  let code = randomBytes(9).toString('base64url')
  const key = randomBytes(32).toString('hex')
  let origin,
    attempts = 0,
    uploading = 0,
    busy = false,
    stopping = false
  const started = Date.now()
  async function handleCommand(command) {
    const { pin, id, action } = command
    switch (action) {
      case 'state':
        return {
          ...peer.state(),
          inbox: peer.inbox,
          last: peer.setting('last'),
          nextHost: peer.setting('bind') || host,
          tray: peer.setting('tray') === '1',
          web: !!companion,
          discovery: discovery?.list(),
        }
      case 'recovery':
        if (command.op === 'list') return { items: recoveryList(peer) }
        if (command.op === 'restore') {
          check(id)
          return restoreBackup(peer, command)
        }
        check(command.op === 'inspect')
        return inspectBackup(peer, command)
      case 'refresh':
        return await peer.refreshAddress(pin, command.address || peer.peer(pin))
      case 'bind':
        check(addresses().includes(command.host))
        peer.setting('bind', command.host)
        break
      case 'tray':
        peer.setting('tray', command.value === true ? '1' : '0')
        break
      case 'invite':
        return { invite: peer.invite() }
      case 'pair':
        return { pin: await peer.pair(command.invite) }
      case 'approve':
        peer.approve(id, command.accept)
        break
      case 'forget':
        peer.forget(pin)
        break
      case 'permissions':
        peer.permissions(pin, command.list)
        break
      case 'autoAccept':
        peer.autoAccept(pin, command.enabled)
        break
      case 'transfer':
        if (command.operation === 'importFolder') return await peer.importProposal(id)
        peer.control(id, command.operation)
        break
      case 'openFolder':
        await openItem(peer.inbox, true)
        break
      case 'save':
      case 'discard':
      case 'preview':
      case 'copy':
      case 'openLink': {
        const transfer = peer.job(id, null, 'in')
        check(!pin || pin === transfer.pin, 'DENIED')
        peer.peer(transfer.pin, transfer.kind)
        check(
          transfer.status === 'done' &&
            transfer.kind !== 'file' &&
            transfer.file &&
            fs.existsSync(transfer.file),
          'UNAVAILABLE',
        )
        if (action === 'preview') {
          check(transfer.kind === 'link')
          return { url: parseWebLink(fs.readFileSync(transfer.file, 'utf8')) }
        }
        return await peer.consume(id, action, async (current) => {
          if (action === 'discard') return
          if (action === 'save') {
            fs.copyFileSync(
              current.file,
              availablePath(peer.inbox, current.name),
              fs.constants.COPYFILE_EXCL,
            )
            return
          }
          if (action === 'copy')
            return clipboard(
              current.file,
              current.kind === 'clipboard' && /\.png$/i.test(current.name),
            )
          check(current.kind === 'link')
          const remote = peer.peer(current.pin, 'link')
          if (remote.port) await peer.call(current.pin, 'hello')
          else check(Date.now() - (peer.sessions.get(current.pin) || 0) < 10500, 'OFFLINE')
          peer.peer(current.pin, 'link')
          check(peer.job(id).file === current.file, 'DENIED')
          await openItem(fs.readFileSync(current.file, 'utf8'))
        })
      }
      case 'control':
        peer.decideControl(id, command.accept)
        break
      case 'stop':
        stopControls(peer)
        break
      case 'playback': {
        const { group, op, player } = command
        check(group === 'presentation' || group === 'media')
        check(typeof op === 'string' && op.length <= 16)
        return await peer.call(pin, group, { op, player, id: randomUUID(), at: Date.now() })
      }
      case 'monitor':
        return await peer.call(pin, 'monitor')
      case 'sync':
        return await manageShare(peer, command)
      case 'web':
        check(companion, 'UNAVAILABLE')
        return companion.issue(command.scope, id)
      case 'webStop':
        companion?.revoke()
        break
      case 'exit':
        setTimeout(close, 150)
        break
      default:
        throw Error('INVALID')
    }
    return {}
  }
  async function handleRequest(req, res) {
    check('http://' + req.headers.host === origin, 'DENIED')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
      const [file, type] = assets[req.url]
      const data = fs.readFileSync(new URL('./dist/' + file, import.meta.url))
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' })
      res.end(data)
      return
    }
    check(req.method === 'POST' && req.headers.origin === origin, 'DENIED')
    if (req.url === '/login') {
      const supplied = decodeJson(await readBody(req, 128)).code
      check(
        code && Date.now() - started < 600000 && ++attempts <= 16 && supplied === code,
        'DENIED',
      )
      code = null
      return sendJson(res, { key })
    }
    check(req.headers.authorization === 'Bearer ' + key, 'DENIED')
    if (req.url === '/upload') {
      check(uploading < 2, 'BUSY')
      const pin = req.headers['x-peer'],
        kind = req.headers['x-kind']
      peer.peer(pin, kind)
      const uploadName = validateFileName(decodeURIComponent(req.headers['x-name']))
      uploading++
      let file
      try {
        file = await stageUpload(peer, req, uploadName, kind)
        const id = await peer.queue(pin, file, kind, uploadName)
        peer.setting('last', pin)
        return sendJson(res, { id })
      } catch (e) {
        if (file && fs.existsSync(file)) fs.unlinkSync(file)
        throw e
      } finally {
        uploading--
      }
    }
    check(req.url === '/api')
    sendJson(res, await handleCommand(decodeJson(await readBody(req))))
  }
  const server = http.createServer({ requestTimeout: 120000 }, (req, res) =>
    handleRequest(req, res).catch((e) => {
      if (!res.headersSent) sendJson(res, { error: protocolErrorCode(e) }, 403)
    }),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  const retry = new Map()
  async function reconnect(pin) {
    const last = retry.get(pin)
    if (last?.active || last?.next > Date.now()) return
    retry.set(pin, { active: true })
    try {
      await peer.call(pin, 'hello')
      retry.delete(pin)
    } catch (error) {
      if (stopping) return
      const delay = Math.min(30000, (last?.delay || 2000) * 2)
      retry.set(pin, { delay, next: Date.now() + delay })
      if (!['OFFLINE', 'IDENTITY', 'DENIED'].includes(error.message)) return
      for (const item of discovery?.list().items || []) {
        if (stopping || item.label !== 'Bridge-' + pin.slice(0, 10)) continue
        try {
          await peer.refreshAddress(pin, item)
          retry.delete(pin)
          return
        } catch (e) {
          if (e.message === 'DENIED') return
        }
      }
    }
  }
  let tick = 0
  const transferTimer = setInterval(() => {
    if (stopping) return
    if (tick++ % 5 === 0) {
      for (const { pin } of peer.all('SELECT pin FROM peers WHERE port IS NOT NULL LIMIT 24'))
        void reconnect(pin)
    }
    if (busy) return
    const row = peer.one(
      "SELECT id FROM jobs JOIN peers USING(pin) WHERE dir='out' AND status IN ('queued','waiting') AND port IS NOT NULL ORDER BY touched LIMIT 1",
    )
    if (row && !(retry.get(peer.job(row.id).pin)?.next > Date.now())) {
      busy = true
      peer
        .send(row.id)
        .catch(() => {})
        .finally(() => (busy = false))
    }
  }, 800)
  function close() {
    if (stopping) return
    stopping = true
    clearInterval(transferTimer)
    server.close()
    server.closeAllConnections()
    companion?.close()
    discovery?.close()
    peer.close()
  }
  return { origin, code, peer, close }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const host = process.argv[2] || '127.0.0.1'
  if (host === '--addresses') {
    console.log(addresses().join('\n'))
    process.exit()
  }
  const app = await startDesktop({
    host,
    port: Number(process.argv[3] ?? 47361),
    web: !!process.env.BRIDGE_WEB_HOST,
  })
  if (process.send) process.send({ origin: app.origin, code: app.code })
  else {
    console.log('Bridge · ' + app.origin + '  [' + app.peer.host + ':' + app.peer.port + ']')
    if (process.stdout.isTTY)
      console.log('Single-use local code (10 min)  ' + app.code)
    else if (process.env.BRIDGE_TAURI === '1')
      console.log(JSON.stringify({ origin: app.origin, code: app.code }))
    else console.error('Run npm start in an interactive terminal.')
  }
  if (process.env.BRIDGE_TAURI === '1') {
    process.stdin.resume()
    process.stdin.once('end', () => app.close())
  }
  process.once('SIGINT', () => app.close())
  process.once('SIGTERM', () => app.close())
}
