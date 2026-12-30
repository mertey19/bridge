import https from 'node:https'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import os from 'node:os'
import { loadIdentity, certificatePin } from './identity.mjs'
import { readBody, decodeMessage, sendJson, requestPeer } from './tls.mjs'
import { TransferStore, finalStates } from '../core/store.mjs'
import {
  endpoint,
  check,
  protocol,
  validateFileName,
  validateOffer,
  isPrivateAddress,
  protocolErrorCode,
  hashFile,
} from '../core/guard.mjs'
import { handlePlatformRequest, stopControls } from '../platform/actions.mjs'
import { serveShare, shareState, watchShare, changeToken, reconcileShare } from '../core/sync.mjs'
import { respondToControlRequest } from '../platform/controller.mjs'
export const addresses = () => [
  ...new Set([
    '127.0.0.1',
    ...Object.values(os.networkInterfaces())
      .flat()
      .map((i) => i.address)
      .filter(isPrivateAddress),
  ]),
]
const transferStatus = (transfer) => ({
  id: transfer.id,
  status: transfer.status,
  offset: transfer.offset,
  sha: transfer.sha,
  error: transfer.error,
})
export class BridgePeer extends TransferStore {
  pending = new Map()
  sessions = new Map()
  remoteGrants = new Map()
  active = new Map()
  sockets = new Map()
  rates = new Map()
  watches = new Map()
  receiving = new Set()
  constructor(dir, name) {
    super(dir)
    this.name = validateFileName(name)
  }
  async open(host = '127.0.0.1', port = 0) {
    check(addresses().includes(host))
    this.keys = await loadIdentity(this.dir)
    this.host = host
    const listener = (this.server = https.createServer(
      {
        key: this.keys.key,
        cert: this.keys.cert,
        minVersion: 'TLSv1.3',
        requestCert: true,
        rejectUnauthorized: false,
        sessionTimeout: 1,
        handshakeTimeout: 5000,
        requestTimeout: 15000,
        headersTimeout: 10000,
        maxHeaderSize: 4096,
      },
      (req, res) => {
        this.route(req, res).catch((e) => {
          if (!res.headersSent && !res.destroyed) sendJson(res, { error: protocolErrorCode(e) }, 403)
        })
      },
    ))
    listener.maxConnections = 32
    listener.keepAliveTimeout = 3000
    listener.listen(port, host)
    await once(listener, 'listening')
    this.port = listener.address().port
    for (const { pin } of this.all('SELECT pin FROM peers')) watchShare(this, pin)
    return this
  }
  invite() {
    this.invitation = {
      v: 1,
      host: this.host,
      port: this.port,
      pin: this.keys.pin,
      token: randomBytes(32).toString('hex'),
      expires: Date.now() + 120000,
      name: this.name,
    }
    return this.invitation
  }
  async pair(invite) {
    check(invite.v === 1 && invite.expires > Date.now(), 'EXPIRED')
    const p = endpoint(invite)
    check(p.pin !== this.keys.pin, 'IDENTITY')
    const result = await requestPeer(this.keys, p, 'pair', {
      token: invite.token,
      name: this.name,
      port: this.port,
    })
    this.addPeer({ ...p, name: result.name })
    return p.pin
  }
  async pairing(pin, ip, messageData, res) {
    const inv = this.invitation
    check(
      inv && inv.token === messageData.token && Date.now() < inv.expires && pin !== this.keys.pin,
      'INVITE',
    )
    check(this.pending.size < 4, 'BUSY')
    const p = { pin, name: validateFileName(messageData.name) }
    if (messageData.port) Object.assign(p, endpoint({ host: ip, port: messageData.port, pin }))
    this.invitation = null
    const id = randomUUID()
    return await new Promise((resolve, reject) => {
      const expire = setTimeout(() => finish(false), inv.expires - Date.now())
      const finish = (accept) => {
        if (!this.pending.delete(id)) return
        clearTimeout(expire)
        try {
          check(accept && Date.now() < inv.expires && !res.destroyed, 'DENIED')
          this.addPeer(p)
          resolve({ name: this.name, permissions: ['file'] })
        } catch (e) {
          reject(e)
        }
      }
      res.on('close', () => finish(false))
      this.pending.set(id, { ...p, id, finish })
    })
  }
  approve(id, accept) {
    const p = this.pending.get(id)
    check(p, 'EXPIRED')
    p.finish(accept === true)
  }
  decideControl(id, accept) {
    respondToControlRequest(this, id, accept)
  }
  permissions(pin, list) {
    check(Array.isArray(list) && list.every((k) => protocol.permissions.includes(k)))
    this.peer(pin)
    this.run('UPDATE peers SET permissions=? WHERE pin=?', JSON.stringify(list), pin)
    if (!list.includes('file')) this.setting('auto:' + pin, '')
    if (!list.includes('folder')) {
      this.run('DELETE FROM sync WHERE pair=?', pin)
      this.setting('syncConfig:' + pin, '')
      watchShare(this, pin)
      this.setting('source:' + pin, '')
      this.setting('folder:' + pin, '')
      this.setting('undo:' + pin, '')
    }
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE pin=? AND kind!='file' AND status='done'",
      pin,
    ))
      if (!list.includes(transfer.kind)) this.clearPrivate(transfer)
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE pin=? AND status NOT IN ('done','cancelled','denied')",
      pin,
    )) {
      if (!list.includes(transfer.kind)) this.control(transfer.id, 'cancelled')
    }
    stopControls(this, pin)
    for (const [socket, key] of this.sockets) if (key === pin) socket.destroy()
  }
  forget(pin) {
    this.permissions(pin, [])
    this.run('DELETE FROM sync WHERE pair=?', pin)
    this.setting('folder:' + pin, '')
    this.run('DELETE FROM peers WHERE pin=?', pin)
    for (const p of this.pending.values()) if (p.pin === pin) p.finish(false)
    this.sessions.delete(pin)
    this.remoteGrants.delete(pin)
  }
  async route(req, res) {
    const pin = certificatePin(req.socket)
    check(req.method === 'POST' && req.url.startsWith('/v1/'), 'VERSION')
    const [action, id, at, extra] = req.url.slice(4).split('/')
    check(extra === undefined)
    if (action === 'chunk') {
      const job = this.job(id, pin, 'in')
      this.peer(pin, job.kind)
      check(this.receiving.size < 4 && !this.receiving.has(id), 'BUSY')
      this.receiving.add(id)
      try {
        const input = await readBody(req, protocol.batch)
        const result = await this.receive(pin, id, Number(at), input)
        this.sessions.set(pin, Date.now())
        return sendJson(res, transferStatus(result))
      } finally {
        this.receiving.delete(id)
      }
    }
    const messageData = decodeMessage(await readBody(req, 16384))
    if (action === 'pair')
      return sendJson(res, await this.pairing(pin, req.socket.remoteAddress, messageData, res))
    const p = this.peer(pin)
    if (!this.sockets.has(req.socket)) {
      const socket = req.socket
      this.sockets.set(socket, pin)
      socket.once('close', () => this.sockets.delete(socket))
    }
    this.sessions.set(pin, Date.now())
    if (action === 'hello')
      return sendJson(res, {
        name: this.name,
        permissions: p.permissions,
        chunk: protocol.chunk,
        folderChange: changeToken(this, pin),
      })
    if (action === 'manifest' || action === 'block') {
      const result = await serveShare(this, pin, action, messageData, res)
      if (result) sendJson(res, result)
      return
    }
    if (action === 'offer')
      return sendJson(res, { ...transferStatus(this.incoming(pin, messageData)), batch: protocol.batch })
    if (action === 'cancel' || action === 'decline') {
      const transfer = this.job(id, pin, action === 'cancel' ? 'in' : 'out')
      if (!finalStates.includes(transfer.status))
        this.change(id, action === 'cancel' ? 'cancelled' : 'denied')
      return sendJson(res, transferStatus(this.job(id)))
    }
    if (action === 'poll') {
      const items = this.all(
        "SELECT * FROM jobs WHERE pin=? AND dir='out' AND status IN ('queued','sending','waiting') ORDER BY touched LIMIT 16",
        pin,
      )
      return sendJson(res, {
        items: items.filter((transfer) => p.permissions.includes(transfer.kind)).map(validateOffer),
      })
    }
    if (action === 'read' || action === 'receipt') {
      const transfer = this.job(id, pin, 'out')
      this.peer(pin, transfer.kind)
      if (action === 'receipt') {
        check(
          ['queued', 'sending', 'waiting', 'done'].includes(transfer.status) &&
            messageData.sha === transfer.sha &&
            messageData.size === transfer.size,
          'INTEGRITY',
        )
        this.progress(id, transfer.size)
        this.mark(id, 'done')
        this.clearPrivate(transfer)
        return sendJson(res, transferStatus(this.job(id)))
      }
      check(['queued', 'sending', 'waiting'].includes(transfer.status), 'CANCELLED')
      const b = this.read(transfer, messageData.offset)
      this.progress(id, messageData.offset)
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return res.end(b)
    }
    return sendJson(res, await handlePlatformRequest(this, pin, action, messageData))
  }
  async call(pin, route, data, raw = false, signal) {
    const p = this.peer(pin)
    check(p.port, 'OFFLINE')
    const r = await requestPeer(this.keys, p, route, data, raw, signal)
    this.peer(pin)
    this.sessions.set(pin, Date.now())
    if (route === 'hello') {
      const granted = Array.isArray(r.permissions)
        ? protocol.permissions.filter((permission) => r.permissions.includes(permission))
        : []
      this.remoteGrants.set(pin, { at: Date.now(), granted })
      void reconcileShare(this, pin, r.folderChange)
    }
    return r
  }
  state() {
    const peers = this.all('SELECT pin FROM peers').map(({ pin }) => ({
      ...this.peer(pin),
      share: shareState(this, pin),
      changes: this.watches.get(pin)?.count,
      auto: this.setting('auto:' + pin) === this.inbox,
      seen: this.sessions.get(pin) || 0,
      remoteGrants:
        Date.now() - (this.remoteGrants.get(pin)?.at || 0) < 10500
          ? this.remoteGrants.get(pin).granted
          : [],
    }))
    const jobs = this.all(
      "SELECT id,dir,name,size,kind,pin,offset,touched,error,status,(file IS NOT NULL) AS available FROM jobs ORDER BY (status NOT IN ('done','cancelled','denied')) DESC,touched DESC LIMIT 160",
    )
    for (const transfer of jobs) transfer.speed = this.rates.get(transfer.id) || 0
    return {
      name: this.name,
      pin: this.keys.pin,
      host: this.host,
      port: this.port,
      peers,
      jobs,
      pending: [...this.pending.values()].map(({ finish: _finish, ...pending }) => pending),
      addresses: addresses(),
      control: this.controlState,
    }
  }
  control(id, action) {
    const transfer = this.job(id)
    this.change(id, action)
    this.active.get(id)?.abort()
    if (transfer.dir === 'out' && action === 'cancelled')
      this.call(transfer.pin, 'cancel/' + id).catch(() => {})
  }
  async send(id) {
    const transfer = this.job(id, null, 'out')
    const { pin } = transfer
    this.peer(pin, transfer.kind)
    check(!this.active.has(id) && ['queued', 'waiting', 'sending'].includes(transfer.status), 'BUSY')
    const controller = new AbortController()
    this.active.set(id, controller)
    const start = performance.now()
    let sent = 0
    const live = () => {
      check(!controller.signal.aborted, 'CANCELLED')
      this.peer(pin, transfer.kind)
    }
    try {
      let r = await this.call(pin, 'offer', validateOffer(transfer), false, controller.signal)
      live()
      if (r.status === 'pending' || r.status === 'paused' || r.status === 'verifying') {
        this.mark(id, 'waiting')
        return r
      }
      if (['denied', 'cancelled'].includes(r.status)) {
        this.mark(id, r.status)
        this.clearPrivate(transfer)
        return r
      }
      if (r.status === 'receiving') {
        check((await hashFile(transfer.file)) === transfer.sha, 'INTEGRITY')
        live()
        this.mark(id, 'sending')
      }
      const blockSize = r.batch === protocol.batch ? protocol.batch : protocol.chunk
      while (r.status === 'receiving') {
        live()
        const bytes = this.read(transfer, r.offset, blockSize)
        const next = await this.call(
          pin,
          'chunk/' + id + '/' + r.offset,
          bytes,
          false,
          controller.signal,
        )
        live()
        check(next.offset === r.offset + bytes.length && next.sha === transfer.sha, 'OFFSET')
        sent += bytes.length
        this.progress(id, next.offset)
        this.rates.set(id, Math.round((sent * 1000) / Math.max(1, performance.now() - start)))
        r = next
      }
      check(r.status === 'done' && r.offset === transfer.size && r.sha === transfer.sha, 'INTEGRITY')
      this.mark(id, 'done')
      this.progress(id, transfer.size)
      this.clearPrivate(transfer)
      return { ...r, sent }
    } catch (e) {
      if (!controller.signal.aborted)
        this.mark(id, e.message === 'OFFLINE' ? 'queued' : 'failed', protocolErrorCode(e))
      throw e
    } finally {
      this.active.delete(id)
      this.rates.delete(id)
    }
  }
  close() {
    for (const p of this.pending.values()) p.finish(false)
    for (const c of this.active.values()) c.abort()
    stopControls(this)
    for (const state of this.watches.values()) state.watcher?.close()
    this.watches.clear()
    this.server.close()
    this.server.closeAllConnections()
    this.db.close()
  }
}
