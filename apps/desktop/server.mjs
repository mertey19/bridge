import { recoveryList, restoreBackup, inspectBackup } from '../../crates/core/recovery.mjs'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import {
  windows,
  registerExplorer,
  explorerQueue,
  fileNotifications,
  startClipboard,
} from '../../crates/platform/windows.mjs'
import { windowsUpdates } from '../../crates/platform/updates.mjs'
import { previewFile } from '../../crates/core/preview.mjs'
import { BridgePeer, addresses, preferredAddress } from '../../crates/transport/peer.mjs'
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
import { startPhone } from '../web/phone.mjs'
import { maxFile as phoneFileLimit } from '../web/phone-wire.mjs'
import { startWebGateway } from '../web/server.mjs'
import { discover } from '../../crates/transport/discovery.mjs'

const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/latin.woff2': ['latin.woff2', 'font/woff2'],
  '/latin-ext.woff2': ['latin-ext.woff2', 'font/woff2'],
  '/app.css': ['app.css', 'text/css'],
  '/bridge.svg': ['bridge.svg', 'image/svg+xml'],
}
const defaultProfileDir = path.resolve(
  process.env.BRIDGE_PROFILE_DIR ||
    path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'Library', 'Application Support'),
      'BridgeLocal',
    ),
)
export async function stageUpload(peer, request, name, kind, maxBytes = protocol.maxFile) {
  check(['file', 'link', 'clipboard'].includes(kind))
  const size = Number(request.headers['content-length'])
  check(Number.isSafeInteger(size) && size >= 0 && size <= maxBytes, 'TOO_LARGE')
  if (kind === 'link') check(size <= 8192, 'TOO_LARGE')
  if (kind === 'clipboard')
    check(size <= protocol.clipboard.maxBytes && /\.(txt|png)$/i.test(name), 'TOO_LARGE')
  const disk = fs.statfsSync(peer.cache)
  check(disk.bavail * disk.bsize >= size + 16777216, 'SPACE')
  const file = path.join(
    validateLocalPath(peer.cache, true),
    randomUUID() + path.extname(validateFileName(name)),
  )
  const fileHandle = fs.openSync(file, 'wx', 0o600)
  let receivedBytes = 0
  let uploadComplete = false
  try {
    for await (const chunk of request) {
      receivedBytes += chunk.length
      check(receivedBytes <= size, 'TOO_LARGE')
      check(fs.writeSync(fileHandle, chunk) === chunk.length, 'SPACE')
    }
    check(receivedBytes === size)
    fs.fsyncSync(fileHandle)
    if (kind === 'link') parseWebLink(fs.readFileSync(file, 'utf8'))
    uploadComplete = true
    return file
  } finally {
    fs.closeSync(fileHandle)
    if (!uploadComplete) fs.unlinkSync(file)
  }
}
export async function startDesktop({
  dir: profileDir = defaultProfileDir,
  host = '127.0.0.1',
  port = 0,
  name = process.env.BRIDGE_DEVICE_NAME || os.hostname(),
  web = false,
} = {}) {
  const peer = new BridgePeer(profileDir, name)
  if (host === 'saved') {
    const savedHost = peer.setting('bind')
    host =
      savedHost === 'auto'
        ? preferredAddress()
        : addresses().includes(savedHost)
          ? savedHost
          : '127.0.0.1'
  }
  await peer.open(host, port)
  const companion = web ? await startWebGateway(peer, stageUpload) : null
  let phone,
    startingPhone = false
  const updates = windows ? windowsUpdates(peer) : null
  const notices = windows ? fileNotifications(peer) : null
  const selections = windows ? explorerQueue(profileDir) : null
  const startDiscovery = () => (process.env.BRIDGE_DISCOVERY !== '0' ? discover(peer) : null)
  let discovery = startDiscovery()
  async function selectNetwork(choice) {
    const address = choice === 'auto' ? preferredAddress() : choice
    check(addresses().includes(address))
    check(!peer.switching, 'BUSY')
    if (address !== peer.host) {
      check(!companion, 'BUSY')
      await peer.listen(address, peer.port)
      discovery?.close()
      discovery = startDiscovery()
      retriesByPin.clear()
    }
    peer.setting('bind', choice)
  }
  let loginCode = randomBytes(9).toString('base64url')
  const sessionKey = randomBytes(32).toString('hex')
  let origin,
    loginAttempts = 0,
    activeUploads = 0,
    sending = false,
    stopping = false
  const startedAt = Date.now()
  async function handleCommand(command) {
    const { pin, id, action } = command
    switch (action) {
      case 'state':
        return {
          ...peer.state(),
          phone: phone?.state(),
          inbox: peer.inbox,
          last: peer.setting('last'),
          nextHost: peer.setting('bind') || peer.host,
          suggestedHost: preferredAddress(),
          windows,
          explorer: peer.setting('explorer') === '1',
          notifications: peer.setting('notifications') === '1',
          shellSelection: peer.setting('explorer') === '1' ? selections?.peek() : undefined,
          liveClipboard: peer.liveClipboard
            ? { pin: peer.liveClipboard.pin, expires: peer.liveClipboard.expires }
            : undefined,
          update: updates?.state(),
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
        await selectNetwork(command.host)
        break
      case 'previewFile':
        return previewFile(peer, id)
      case 'explorer':
        await registerExplorer(command.value === true)
        peer.setting(action, command.value === true ? '1' : '0')
        break
      case 'shellSelection':
        check(selections && peer.setting('explorer') === '1', 'DENIED')
        await selections.decide(peer, id, pin, command.accept)
        break
      case 'notifications':
        check(windows, 'UNSUPPORTED')
        peer.setting(action, command.value === true ? '1' : '0')
        if (command.value !== true) notices.close()
        break
      case 'liveClipboard':
        check(windows, 'UNSUPPORTED')
        if (command.value === true) startClipboard(peer, pin)
        else peer.liveClipboard?.stop()
        break
      case 'updates':
        check(updates, 'UNSUPPORTED')
        updates.enable(command.value === true)
        break
      case 'installUpdate':
        check(updates, 'UNSUPPORTED')
        await updates.install()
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
        phone?.stop()
        peer.liveClipboard?.stop()
        stopControls(peer)
        break
      case 'playback': {
        const { group, op: operation, player } = command
        check(group === 'presentation' || group === 'media')
        check(typeof operation === 'string' && operation.length <= 16)
        return await peer.call(pin, group, {
          op: operation,
          ...(operation === 'laser' ? { x: command.x, y: command.y } : {}),
          player,
          id: randomUUID(),
          at: Date.now(),
        })
      }
      case 'monitor':
        return await peer.call(pin, 'monitor')
      case 'sync':
        return await manageShare(peer, command)
      case 'phone': {
        if (command.op === 'start') {
          check(!startingPhone && !phone?.state(), 'BUSY')
          const address = command.host || preferredAddress()
          check(address !== '127.0.0.1' && addresses().includes(address), 'OFFLINE')
          startingPhone = true
          try {
            const connecting = await startPhone(peer, address)
            if (stopping) connecting.stop()
            else phone = connecting
          } finally {
            startingPhone = false
          }
        } else {
          check(phone, 'EXPIRED')
          phone.desktop(command)
        }
        break
      }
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
  async function handleRequest(request, response) {
    check('http://' + request.headers.host === origin, 'DENIED')
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'",
    )
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Cache-Control', 'no-store')
    if (request.method === 'GET' && Object.hasOwn(assets, request.url)) {
      const [file, contentType] = assets[request.url]
      const asset = fs.readFileSync(new URL('./dist/' + file, import.meta.url))
      response.writeHead(200, { 'Content-Type': contentType + '; charset=utf-8' })
      response.end(asset)
      return
    }
    check(request.method === 'POST' && request.headers.origin === origin, 'DENIED')
    if (request.url === '/login') {
      const submittedCode = decodeJson(await readBody(request, 128)).code
      check(
        loginCode &&
          Date.now() - startedAt < 600000 &&
          ++loginAttempts <= 16 &&
          submittedCode === loginCode,
        'DENIED',
      )
      loginCode = null
      return sendJson(response, { key: sessionKey })
    }
    check(request.headers.authorization === 'Bearer ' + sessionKey, 'DENIED')
    if (request.url === '/upload') {
      check(activeUploads < 2, 'BUSY')
      const pin = request.headers['x-peer'],
        kind = request.headers['x-kind']
      if (phone && pin === phone.id) {
        const recipient = phone
        recipient.requireFiles()
        check(kind === 'file', 'INVALID')
        const name = validateFileName(decodeURIComponent(request.headers['x-name']))
        activeUploads++
        let staged
        try {
          staged = await stageUpload(peer, request, name, 'file', phoneFileLimit)
          const offered = recipient.offer(staged, name, fs.statSync(staged).size)
          staged = undefined
          return sendJson(response, offered)
        } finally {
          activeUploads--
          if (staged) fs.rmSync(staged, { force: true })
        }
      }
      peer.peer(pin, kind)
      const uploadName = validateFileName(decodeURIComponent(request.headers['x-name']))
      activeUploads++
      let stagedFile
      try {
        stagedFile = await stageUpload(peer, request, uploadName, kind)
        const transferId = await peer.queue(pin, stagedFile, kind, uploadName)
        peer.setting('last', pin)
        return sendJson(response, { id: transferId })
      } catch (error) {
        if (stagedFile && fs.existsSync(stagedFile)) fs.unlinkSync(stagedFile)
        throw error
      } finally {
        activeUploads--
      }
    }
    check(request.url === '/api')
    sendJson(response, await handleCommand(decodeJson(await readBody(request))))
  }
  const server = http.createServer({ requestTimeout: 120000 }, (request, response) =>
    handleRequest(request, response).catch((error) => {
      if (!response.headersSent) sendJson(response, { error: protocolErrorCode(error) }, 403)
    }),
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  const retriesByPin = new Map()
  async function reconnect(pin) {
    const previousAttempt = retriesByPin.get(pin)
    if (previousAttempt?.active || previousAttempt?.next > Date.now()) return
    retriesByPin.set(pin, { active: true })
    try {
      await peer.call(pin, 'hello')
      retriesByPin.delete(pin)
    } catch (error) {
      if (stopping) return
      const delayMs = Math.min(30000, (previousAttempt?.delay || 2000) * 2)
      retriesByPin.set(pin, { delay: delayMs, next: Date.now() + delayMs })
      if (!['OFFLINE', 'IDENTITY', 'DENIED'].includes(error.message)) return
      for (const candidate of discovery?.list().items || []) {
        if (stopping || candidate.label !== 'Bridge-' + pin.slice(0, 10)) continue
        try {
          await peer.refreshAddress(pin, candidate)
          retriesByPin.delete(pin)
          return
        } catch (refreshError) {
          if (refreshError.message === 'DENIED') return
        }
      }
    }
  }
  let tick = 0
  const transferTimer = setInterval(() => {
    if (stopping) return
    if (notices) notices.update(peer.setting('notifications') === '1')
    if (tick++ % 5 === 0) {
      if (!companion && peer.setting('bind') === 'auto' && preferredAddress() !== peer.host)
        void selectNetwork('auto').catch(() => {})
      for (const { pin } of peer.all('SELECT pin FROM peers WHERE port IS NOT NULL LIMIT 24'))
        void reconnect(pin)
    }
    if (sending) return
    const nextTransfer = peer.one(
      "SELECT id FROM jobs JOIN peers USING(pin) WHERE dir='out' AND status IN ('queued','waiting') AND port IS NOT NULL ORDER BY touched LIMIT 1",
    )
    if (nextTransfer && !(retriesByPin.get(peer.job(nextTransfer.id).pin)?.next > Date.now())) {
      sending = true
      peer
        .send(nextTransfer.id)
        .catch(() => {})
        .finally(() => (sending = false))
    }
  }, 800)
  function close() {
    if (stopping) return
    stopping = true
    clearInterval(transferTimer)
    server.close()
    server.closeAllConnections()
    notices?.close()
    updates?.stop()
    phone?.stop()
    companion?.close()
    discovery?.close()
    peer.close()
  }
  return { origin, code: loginCode, peer, close }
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
    if (process.stdout.isTTY) console.log('Single-use local code (10 min)  ' + app.code)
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
