import { checkFolderProposal, importFolderProposal } from '../core/sync.mjs'
import fs from 'node:fs'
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
      .map((networkInterface) => networkInterface.address)
      .filter(isPrivateAddress),
  ]),
]
export function preferredAddress(interfaces = os.networkInterfaces()) {
  const candidates = []
  for (const [name, entries] of Object.entries(interfaces)) {
    if (/loopback|vpn|vEthernet|virtual|docker|vmware|tailscale|^utun|^tun|^tap/i.test(name))
      continue
    for (const { address, internal } of entries || []) {
      if (!internal && isPrivateAddress(address) && !/^(127|169)\./.test(address))
        candidates.push({ address, wireless: /wi.?fi|wireless|wlan|^en0$/i.test(name) })
    }
  }
  return (
    candidates.find((candidate) => candidate.wireless)?.address ||
    candidates[0]?.address ||
    '127.0.0.1'
  )
}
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
  networkEpoch = new Map()
  reconnecting = new Set()
  closed = false
  async refreshAddress(pin, candidate, stillValid = () => true) {
    this.peer(pin)
    check(!candidate.pin || candidate.pin === pin, 'IDENTITY')
    const candidateEndpoint = endpoint({ ...candidate, pin })
    check((candidateEndpoint.host === '127.0.0.1') === (this.host === '127.0.0.1'), 'DENIED')
    const expectedEpoch = this.networkEpoch.get(pin)
    const reply = await requestPeer(this.keys, candidateEndpoint, 'hello')
    check(!this.closed && stillValid() && this.networkEpoch.get(pin) === expectedEpoch, 'DENIED')
    const knownPeer = this.peer(pin)
    check(Array.isArray(reply.permissions), 'INVALID')
    if (knownPeer.host !== candidateEndpoint.host || knownPeer.port !== candidateEndpoint.port) {
      this.networkEpoch.set(pin, randomUUID())
      stopControls(this, pin)
      this.closePeerSockets(pin)
      for (const [transferId, controller] of this.active)
        if (this.job(transferId).pin === pin) {
          controller.abort()
          if (!finalStates.includes(this.job(transferId).status)) this.mark(transferId, 'queued')
        }
      this.run(
        'UPDATE peers SET host=?,port=? WHERE pin=?',
        candidateEndpoint.host,
        candidateEndpoint.port,
        pin,
      )
      this.remoteGrants.delete(pin)
    }
    this.sessions.set(pin, Date.now())
    return { host: candidateEndpoint.host, port: candidateEndpoint.port }
  }
  active = new Map()
  sockets = new Map()
  rates = new Map()
  samples = new Map()
  sampleSpeed(transfer, now = Date.now()) {
    if (!['receiving', 'sending', 'waiting', 'queued'].includes(transfer.status)) {
      this.samples.delete(transfer.id)
      return
    }
    let sample = this.samples.get(transfer.id)
    if (!sample || sample.offset > transfer.offset) {
      sample = { at: now, offset: transfer.offset, rates: [] }
      this.samples.set(transfer.id, sample)
    }
    const elapsed = now - sample.at
    if (elapsed >= 600) {
      sample.rates.push(Math.round(((transfer.offset - sample.offset) * 1000) / elapsed))
      if (sample.rates.length > 24) sample.rates.shift()
      sample.at = now
      sample.offset = transfer.offset
    }
    const recent = sample.rates.slice(-3)
    if (recent.length)
      transfer.speed = Math.round(recent.reduce((sum, rate) => sum + rate, 0) / recent.length)
    if (sample.rates.some((rate) => rate > 0)) transfer.rates = [...sample.rates]
  }
  watches = new Map()
  receiving = new Set()
  constructor(profileDir, name) {
    super(profileDir)
    this.name = validateFileName(name)
  }
  async open(host = '127.0.0.1', port = 0) {
    check(addresses().includes(host))
    this.keys = await loadIdentity(this.dir)
    await this.listen(host, port)
    for (const { pin } of this.all('SELECT pin FROM peers')) watchShare(this, pin)
    return this
  }
  async listen(host, port) {
    check(addresses().includes(host))
    check(
      !this.switching && !this.active.size && !this.pending.size && !this.receiving.size,
      'BUSY',
    )
    this.switching = true
    const listener = https.createServer(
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
      (request, response) => {
        this.handleRequest(request, response).catch((error) => {
          if (!response.headersSent && !response.destroyed)
            sendJson(response, { error: protocolErrorCode(error) }, 403)
        })
      },
    )
    listener.maxConnections = 32
    listener.keepAliveTimeout = 3000
    try {
      listener.listen(port, host)
      await once(listener, 'listening')
      check(!this.closed && !this.active.size && !this.pending.size && !this.receiving.size, 'BUSY')
      if (this.server) {
        stopControls(this)
        this.liveClipboard?.stop()
        this.server.close()
        this.server.closeAllConnections()
        this.sessions.clear()
        this.remoteGrants.clear()
        this.invitation = null
      }
      this.server = listener
      this.host = host
      this.port = listener.address().port
    } catch (error) {
      listener.close()
      throw error
    } finally {
      this.switching = false
    }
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
    const remoteEndpoint = endpoint(invite)
    check(remoteEndpoint.pin !== this.keys.pin, 'IDENTITY')
    const epoch = this.networkEpoch.get(remoteEndpoint.pin)
    const result = await requestPeer(this.keys, remoteEndpoint, 'pair', {
      token: invite.token,
      name: this.name,
      port: this.port,
    })
    check(!this.closed && this.networkEpoch.get(remoteEndpoint.pin) === epoch, 'DENIED')
    check(Date.now() < invite.expires, 'EXPIRED')
    if (this.one('SELECT pin FROM peers WHERE pin=?', remoteEndpoint.pin))
      await this.refreshAddress(
        remoteEndpoint.pin,
        remoteEndpoint,
        () => Date.now() < invite.expires,
      )
    else this.addPeer({ ...remoteEndpoint, name: result.name })
    return remoteEndpoint.pin
  }
  async handlePairRequest(pin, remoteAddress, pairRequest, response) {
    const invitation = this.invitation
    check(
      invitation &&
        invitation.token === pairRequest.token &&
        Date.now() < invitation.expires &&
        pin !== this.keys.pin,
      'INVITE',
    )
    check(this.pending.size < 4, 'BUSY')
    const applicant = { pin, name: validateFileName(pairRequest.name) }
    if (pairRequest.port)
      Object.assign(applicant, endpoint({ host: remoteAddress, port: pairRequest.port, pin }))
    this.invitation = null
    const requestId = randomUUID()
    return await new Promise((resolve, reject) => {
      const approvalTimer = setTimeout(() => settlePairing(false), invitation.expires - Date.now())
      const settlePairing = async (accept) => {
        if (!this.pending.delete(requestId)) return
        clearTimeout(approvalTimer)
        try {
          check(accept && Date.now() < invitation.expires && !response.destroyed, 'DENIED')
          if (this.one('SELECT pin FROM peers WHERE pin=?', pin)) {
            if (applicant.port)
              await this.refreshAddress(
                pin,
                applicant,
                () => !response.destroyed && Date.now() < invitation.expires,
              )
          } else this.addPeer(applicant)
          resolve({ name: this.name, permissions: this.peer(pin).permissions })
        } catch (error) {
          reject(error)
        }
      }
      response.on('close', () => settlePairing(false))
      this.pending.set(requestId, { ...applicant, id: requestId, finish: settlePairing })
    })
  }
  approve(requestId, accept) {
    const pendingRequest = this.pending.get(requestId)
    check(pendingRequest, 'EXPIRED')
    pendingRequest.finish(accept === true)
  }
  decideControl(requestId, accept) {
    respondToControlRequest(this, requestId, accept)
  }
  permissions(pin, permissions) {
    check(
      Array.isArray(permissions) &&
        permissions.every((permission) => protocol.permissions.includes(permission)),
    )
    this.peer(pin)
    this.run('UPDATE peers SET permissions=? WHERE pin=?', JSON.stringify(permissions), pin)
    if (!permissions.includes('clipboard') && this.liveClipboard?.pin === pin)
      this.liveClipboard.stop()
    if (!permissions.includes('file')) this.setting('auto:' + pin, '')
    if (!permissions.includes('folder')) {
      this.run('DELETE FROM sync WHERE pair=?', pin)
      this.setting('syncConfig:' + pin, '')
      watchShare(this, pin)
      this.setting('source:' + pin, '')
      this.setting('folder:' + pin, '')
    }
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE pin=? AND kind!='file' AND status='done'",
      pin,
    ))
      if (!permissions.includes(transfer.kind) && transfer.dir === 'in' && transfer.file) {
        this.clearPrivate(transfer)
        this.contentState.set(transfer.id, 'revoked')
      }
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE pin=? AND status NOT IN ('done','cancelled','denied')",
      pin,
    )) {
      if (
        !permissions.includes(transfer.kind) ||
        (!permissions.includes('folder') && this.setting('proposal:' + transfer.id))
      )
        this.control(transfer.id, 'cancelled')
    }
    stopControls(this, pin)
    this.closePeerSockets(pin)
  }
  closePeerSockets(pin) {
    for (const [socket, socketPin] of this.sockets) {
      if (socketPin === pin) socket.destroy()
    }
  }
  forget(pin) {
    this.networkEpoch.set(pin, randomUUID())
    this.permissions(pin, [])
    this.run('DELETE FROM sync WHERE pair=?', pin)
    this.setting('folder:' + pin, '')
    this.run('DELETE FROM peers WHERE pin=?', pin)
    for (const pendingRequest of this.pending.values())
      if (pendingRequest.pin === pin) pendingRequest.finish(false)
    this.sessions.delete(pin)
    this.remoteGrants.delete(pin)
  }
  async handleRequest(request, response) {
    const pin = certificatePin(request.socket)
    check(request.method === 'POST' && request.url.startsWith('/v1/'), 'VERSION')
    const [action, transferId, offsetText, unexpectedSegment] = request.url.slice(4).split('/')
    check(unexpectedSegment === undefined)
    if (action === 'clipboardSync') {
      this.peer(pin, 'clipboard')
      const session = this.liveClipboard
      check(session?.accepts(pin) && session.token === transferId, 'DENIED')
      const packet = await readBody(request, 4 * 1024 * 1024 + 1)
      await session.receive(pin, transferId, packet)
      return sendJson(response, { received: true })
    }
    if (action === 'chunk') {
      const job = this.job(transferId, pin, 'in')
      this.peer(pin, job.kind)
      check(this.receiving.size < 4 && !this.receiving.has(transferId), 'BUSY')
      this.receiving.add(transferId)
      try {
        const chunk = await readBody(request, protocol.batch)
        const result = await this.receive(pin, transferId, Number(offsetText), chunk)
        this.sessions.set(pin, Date.now())
        return sendJson(response, transferStatus(result))
      } finally {
        this.receiving.delete(transferId)
      }
    }
    const messageData = decodeMessage(await readBody(request, 16384))
    if (action === 'pair')
      return sendJson(
        response,
        await this.handlePairRequest(pin, request.socket.remoteAddress, messageData, response),
      )
    const sender = this.peer(pin)
    if (!this.sockets.has(request.socket)) {
      const socket = request.socket
      this.sockets.set(socket, pin)
      socket.once('close', () => this.sockets.delete(socket))
    }
    this.sessions.set(pin, Date.now())
    if (action === 'hello')
      return sendJson(response, {
        name: this.name,
        permissions: sender.permissions,
        chunk: protocol.chunk,
        clipboard: protocol.clipboard,
        clipboardSession: this.liveClipboard?.accepts(pin) ? this.liveClipboard.token : undefined,
        folderChange: changeToken(this, pin),
      })
    if (action === 'manifest' || action === 'block') {
      const result = await serveShare(this, pin, action, messageData, response)
      if (result) sendJson(response, result)
      return
    }
    if (action === 'folderOffer') {
      const proposal = validateOffer(messageData)
      if (proposal.name !== messageData.name) throw Error('CONFLICT')
      checkFolderProposal(this, pin, messageData)
      const proposalKey = 'proposal:' + proposal.id
      const previous = JSON.parse(this.setting(proposalKey) || 'null')
      if (previous)
        check(
          previous.relative === messageData.relative && previous.share === messageData.share,
          'CONFLICT',
        )
      else check(!this.one('SELECT 1 FROM jobs WHERE id=?', proposal.id), 'CONFLICT')
      this.db.exec('BEGIN IMMEDIATE')
      try {
        const job = this.incoming(pin, proposal, false)
        if (!previous)
          this.setting(
            proposalKey,
            JSON.stringify({ relative: messageData.relative, share: messageData.share }),
          )
        this.db.exec('COMMIT')
        return sendJson(response, { ...transferStatus(job), batch: protocol.batch })
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
    if (action === 'offer')
      return sendJson(response, {
        ...transferStatus(this.incoming(pin, messageData)),
        batch: protocol.batch,
      })
    if (action === 'cancel' || action === 'decline') {
      const transfer = this.job(transferId, pin, action === 'cancel' ? 'in' : 'out')
      if (!finalStates.includes(transfer.status))
        this.change(transferId, action === 'cancel' ? 'cancelled' : 'denied')
      return sendJson(response, transferStatus(this.job(transferId)))
    }
    if (action === 'poll') {
      const items = this.all(
        "SELECT * FROM jobs WHERE pin=? AND dir='out' AND status IN ('queued','sending','waiting') ORDER BY touched LIMIT 16",
        pin,
      )
      return sendJson(response, {
        items: items
          .filter((transfer) => sender.permissions.includes(transfer.kind))
          .map(validateOffer),
      })
    }
    if (action === 'read' || action === 'receipt') {
      const transfer = this.job(transferId, pin, 'out')
      this.peer(pin, transfer.kind)
      if (action === 'receipt') {
        check(
          ['queued', 'sending', 'waiting', 'done'].includes(transfer.status) &&
            messageData.sha === transfer.sha &&
            messageData.size === transfer.size,
          'INTEGRITY',
        )
        this.progress(transferId, transfer.size)
        this.mark(transferId, 'done')
        this.clearPrivate(transfer)
        return sendJson(response, transferStatus(this.job(transferId)))
      }
      check(['queued', 'sending', 'waiting'].includes(transfer.status), 'CANCELLED')
      const chunk = this.read(transfer, messageData.offset)
      this.progress(transferId, messageData.offset)
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      return response.end(chunk)
    }
    return sendJson(response, await handlePlatformRequest(this, pin, action, messageData))
  }
  async call(pin, route, payload, expectBinary = false, signal) {
    const remotePeer = this.peer(pin)
    check(remotePeer.port, 'OFFLINE')
    const epoch = this.networkEpoch.get(pin)
    const reply = await requestPeer(this.keys, remotePeer, route, payload, expectBinary, signal)
    check(!this.closed && epoch === this.networkEpoch.get(pin), 'OFFLINE')
    this.peer(pin)
    this.sessions.set(pin, Date.now())
    if (route === 'hello') {
      const granted = Array.isArray(reply.permissions)
        ? protocol.permissions.filter((permission) => reply.permissions.includes(permission))
        : []
      this.remoteGrants.set(pin, { at: Date.now(), granted })
      void reconcileShare(this, pin, reply.folderChange)
    }
    return reply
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
    for (const id of this.samples.keys())
      if (!jobs.some((job) => job.id === id)) this.samples.delete(id)
    for (const transfer of jobs) {
      transfer.speed = this.rates.get(transfer.id) || 0
      this.sampleSpeed(transfer)
      if (transfer.dir === 'in' && transfer.kind === 'file') {
        const proposal = JSON.parse(this.setting('proposal:' + transfer.id) || 'null')
        const owner = peers.find((device) => device.pin === transfer.pin)
        if (
          proposal &&
          !proposal.applied &&
          owner?.permissions.includes('file') &&
          owner?.share?.rev === proposal.share &&
          !owner.share.paused
        )
          transfer.relative = proposal.relative
      }
      if (transfer.dir === 'in' && transfer.kind !== 'file' && transfer.status === 'done') {
        const file = this.job(transfer.id).file
        const fileStats = file && fs.lstatSync(file, { throwIfNoEntry: false })
        const allowed = peers.some(
          (device) => device.pin === transfer.pin && device.permissions.includes(transfer.kind),
        )
        transfer.available = Number(
          !!fileStats &&
            fileStats.isFile() &&
            fileStats.nlink === 1 &&
            allowed &&
            !this.consuming.has(transfer.id),
        )
        transfer.content =
          this.contentState.get(transfer.id) || (transfer.available ? 'ready' : 'expired')
      }
    }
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
  importProposal(transferId) {
    return importFolderProposal(this, transferId)
  }
  control(transferId, action) {
    const transfer = this.job(transferId)
    this.change(transferId, action)
    this.active.get(transferId)?.abort()
    if (transfer.dir === 'out' && action === 'cancelled')
      this.call(transfer.pin, 'cancel/' + transferId).catch(() => {})
  }
  async send(transferId) {
    const transfer = this.job(transferId, null, 'out')
    const { pin } = transfer
    this.peer(pin, transfer.kind)
    check(
      !this.active.has(transferId) && ['queued', 'waiting', 'sending'].includes(transfer.status),
      'BUSY',
    )
    const controller = new AbortController()
    this.active.set(transferId, controller)
    const startedAt = performance.now()
    let bytesSent = 0
    const assertTransferActive = () => {
      check(!controller.signal.aborted, 'CANCELLED')
      this.peer(pin, transfer.kind)
    }
    try {
      let receiverStatus = await this.call(
        pin,
        'offer',
        validateOffer(transfer),
        false,
        controller.signal,
      )
      assertTransferActive()
      if (
        receiverStatus.status === 'pending' ||
        receiverStatus.status === 'paused' ||
        receiverStatus.status === 'verifying'
      ) {
        this.mark(transferId, 'waiting')
        return receiverStatus
      }
      if (['denied', 'cancelled'].includes(receiverStatus.status)) {
        this.mark(transferId, receiverStatus.status)
        this.clearPrivate(transfer)
        return receiverStatus
      }
      if (receiverStatus.status === 'receiving') {
        check((await hashFile(transfer.file)) === transfer.sha, 'INTEGRITY')
        assertTransferActive()
        this.mark(transferId, 'sending')
      }
      const blockSize = receiverStatus.batch === protocol.batch ? protocol.batch : protocol.chunk
      while (receiverStatus.status === 'receiving') {
        assertTransferActive()
        const bytes = this.read(transfer, receiverStatus.offset, blockSize)
        const acknowledgement = await this.call(
          pin,
          'chunk/' + transferId + '/' + receiverStatus.offset,
          bytes,
          false,
          controller.signal,
        )
        assertTransferActive()
        check(
          acknowledgement.offset === receiverStatus.offset + bytes.length &&
            acknowledgement.sha === transfer.sha,
          'OFFSET',
        )
        bytesSent += bytes.length
        this.progress(transferId, acknowledgement.offset)
        this.rates.set(
          transferId,
          Math.round((bytesSent * 1000) / Math.max(1, performance.now() - startedAt)),
        )
        receiverStatus = acknowledgement
      }
      check(
        receiverStatus.status === 'done' &&
          receiverStatus.offset === transfer.size &&
          receiverStatus.sha === transfer.sha,
        'INTEGRITY',
      )
      this.mark(transferId, 'done')
      this.progress(transferId, transfer.size)
      this.clearPrivate(transfer)
      return { ...receiverStatus, sent: bytesSent }
    } catch (error) {
      if (!controller.signal.aborted)
        this.mark(
          transferId,
          error.message === 'OFFLINE' ? 'queued' : 'failed',
          protocolErrorCode(error),
        )
      throw error
    } finally {
      this.active.delete(transferId)
      this.rates.delete(transferId)
    }
  }
  close() {
    this.liveClipboard?.stop()
    this.closed = true
    for (const pendingRequest of this.pending.values()) pendingRequest.finish(false)
    for (const controller of this.active.values()) controller.abort()
    stopControls(this)
    for (const watch of this.watches.values()) watch.watcher?.close()
    this.watches.clear()
    this.server.close()
    this.server.closeAllConnections()
    this.db.close()
  }
}
