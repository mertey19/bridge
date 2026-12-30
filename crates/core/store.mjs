import { validateClipboard } from './clipboard.mjs'
import { prepareUpgrade, reconcileRecovery } from './recovery.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  validateLocalPath,
  check,
  validateOffer,
  protocol,
  parseWebLink,
  hashFile,
  availablePath,
  validateFileName,
  protocolErrorCode,
} from './guard.mjs'
export const finalStates = ['done', 'denied', 'cancelled']
export class TransferStore {
  contentState = new Map()
  consuming = new Set()
  async consume(transferId, action, performAction) {
    const transfer = this.job(transferId, null, 'in')
    this.peer(transfer.pin, transfer.kind)
    check(['copy', 'openLink', 'discard', 'save'].includes(action))
    check(!this.consuming.has(transferId), 'BUSY')
    check(
      transfer.kind !== 'file' &&
        transfer.status === 'done' &&
        transfer.file &&
        fs.existsSync(transfer.file),
      'UNAVAILABLE',
    )
    this.consuming.add(transferId)
    try {
      validateLocalPath(transfer.file)
      check((await hashFile(transfer.file)) === transfer.sha, 'INTEGRITY')
      this.peer(transfer.pin, transfer.kind)
      check(this.job(transferId).file === transfer.file, 'DENIED')
      await performAction(transfer)
      this.clearPrivate(transfer)
      const content = { copy: 'copied', save: 'saved', discard: 'declined', openLink: 'used' }[
        action
      ]
      this.contentState.set(transferId, content)
      return { content }
    } finally {
      this.consuming.delete(transferId)
    }
  }
  constructor(profileDir) {
    this.dir = profileDir
    this.inbox = path.join(profileDir, 'Inbox')
    this.cache = path.join(profileDir, 'Private')
    for (const directory of [profileDir, this.inbox, this.cache]) {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
      validateLocalPath(directory, true)
    }
    this.db = new DatabaseSync(path.join(profileDir, 'bridge.sqlite'))
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    const schemaVersion = this.one('pragma user_version').user_version
    check(schemaVersion <= 1, 'VERSION')
    if (!schemaVersion) this.db.exec(fs.readFileSync(new URL('001.sql', import.meta.url), 'utf8'))
    if (schemaVersion) prepareUpgrade(this)
    else this.setting('profile:1.1', '1')
    reconcileRecovery(this)
    this.run("UPDATE jobs SET status='queued' WHERE dir='out' AND status IN ('sending','waiting')")
    this.run("UPDATE jobs SET status='receiving' WHERE status='verifying'")
    for (const transfer of this.all("SELECT * FROM jobs WHERE status='publishing'")) {
      const partialFile = this.partialFilePath(transfer)
      const alreadyPublished =
        fs.existsSync(transfer.file) &&
        fs.existsSync(partialFile) &&
        fs.statSync(partialFile, { bigint: true }).ino ===
          fs.statSync(transfer.file, { bigint: true }).ino
      this.mark(transfer.id, alreadyPublished ? 'done' : 'receiving')
      if (alreadyPublished) fs.unlinkSync(partialFile)
    }
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE kind!='file' AND status IN ('done','cancelled','denied')",
    ))
      this.clearPrivate(transfer)
  }
  one(sql, ...parameters) {
    return this.db.prepare(sql).get(...parameters)
  }
  all(sql, ...parameters) {
    return this.db.prepare(sql).all(...parameters)
  }
  run(sql, ...parameters) {
    return this.db.prepare(sql).run(...parameters)
  }
  setting(key, value) {
    if (value !== undefined) this.run('INSERT OR REPLACE INTO settings VALUES(?,?)', key, value)
    return this.one('SELECT value FROM settings WHERE key=?', key)?.value
  }
  peer(pin, permission) {
    const peer = this.one('SELECT * FROM peers WHERE pin=?', pin)
    check(peer, 'DENIED')
    peer.permissions = JSON.parse(peer.permissions)
    if (permission) check(peer.permissions.includes(permission), 'DENIED')
    return peer
  }
  addPeer(peer) {
    check(!this.one('SELECT 1 FROM peers WHERE pin=?', peer.pin), 'CONFLICT')
    this.run(
      'INSERT INTO peers VALUES(?,?,?,?,?)',
      peer.pin,
      validateFileName(peer.name),
      peer.host ?? null,
      peer.port ?? null,
      '["file"]',
    )
  }
  job(transferId, pin, direction) {
    const transfer = this.one('SELECT * FROM jobs WHERE id=?', transferId)
    check(
      transfer && (!pin || pin === transfer.pin) && (!direction || direction === transfer.dir),
      'DENIED',
    )
    return transfer
  }
  mark(transferId, status, error = null) {
    this.run(
      'UPDATE jobs SET status=?,error=?,touched=? WHERE id=?',
      status,
      error,
      Date.now(),
      transferId,
    )
  }
  progress(transferId, offset) {
    this.run('UPDATE jobs SET offset=?,touched=? WHERE id=?', offset, Date.now(), transferId)
  }
  insertTransfer(pin, proposal, direction, file, status) {
    this.peer(pin, proposal.kind)
    check(
      this.one(
        "SELECT count(*) AS activeCount FROM jobs WHERE status NOT IN ('done','denied','cancelled')",
      ).activeCount < 128,
      'BUSY',
    )
    this.run(
      'INSERT INTO jobs(id,pin,dir,kind,name,size,sha,file,status,touched) VALUES(?,?,?,?,?,?,?,?,?,?)',
      proposal.id,
      pin,
      direction,
      proposal.kind,
      proposal.name,
      proposal.size,
      proposal.sha,
      file,
      status,
      Date.now(),
    )
  }
  async queue(pin, file, kind = 'file', name = path.basename(file)) {
    const proposal = validateOffer({
      id: randomUUID(),
      name,
      kind,
      size: fs.statSync(validateLocalPath(file)).size,
      sha: await hashFile(file),
    })
    if (kind === 'clipboard') validateClipboard(file, name)
    this.insertTransfer(pin, proposal, 'out', file, 'queued')
    return proposal.id
  }
  incoming(pin, offer, allowAutoAccept = true) {
    const proposal = validateOffer(offer)
    this.peer(pin, proposal.kind)
    const existingTransfer = this.one('SELECT * FROM jobs WHERE id=?', proposal.id)
    if (existingTransfer) {
      check(
        existingTransfer.pin === pin &&
          existingTransfer.dir === 'in' &&
          existingTransfer.sha === proposal.sha &&
          existingTransfer.size === proposal.size &&
          existingTransfer.name === proposal.name &&
          existingTransfer.kind === proposal.kind,
        'CONFLICT',
      )
    } else {
      this.insertTransfer(pin, proposal, 'in', null, 'pending')
      if (allowAutoAccept && proposal.kind === 'file' && this.setting('auto:' + pin) === this.inbox)
        this.change(proposal.id, 'accept')
    }
    return this.job(proposal.id)
  }
  autoAccept(pin, enabled) {
    this.peer(pin, 'file')
    check(typeof enabled === 'boolean')
    this.setting('auto:' + pin, enabled ? this.inbox : '')
  }
  partialFilePath(transfer) {
    return path.join(
      transfer.kind === 'file' ? this.inbox : this.cache,
      '.bridge-' + transfer.id + '.part',
    )
  }
  clearPrivate(transfer) {
    if (transfer.file && path.dirname(transfer.file) === this.cache && fs.existsSync(transfer.file))
      fs.unlinkSync(transfer.file)
    if (transfer.dir === 'in' && transfer.kind !== 'file')
      this.run('UPDATE jobs SET file=NULL WHERE id=?', transfer.id)
  }
  change(transferId, action) {
    const transfer = this.job(transferId)
    check(!finalStates.includes(transfer.status), 'CONFLICT')
    if (['denied', 'cancelled'].includes(action)) {
      this.mark(transferId, action)
      if (transfer.dir === 'in' && fs.existsSync(this.partialFilePath(transfer)))
        fs.unlinkSync(this.partialFilePath(transfer))
      this.clearPrivate(transfer)
      return
    }
    this.peer(transfer.pin, transfer.kind)
    if (action === 'accept') {
      check(transfer.dir === 'in' && transfer.status === 'pending', 'CONFLICT')
      const partialFile = this.partialFilePath(transfer)
      validateLocalPath(path.dirname(partialFile), true)
      const disk = fs.statfsSync(path.dirname(partialFile))
      check(disk.bavail * disk.bsize >= transfer.size + 16 * 1024 * 1024, 'SPACE')
      fs.closeSync(fs.openSync(partialFile, 'wx', 0o600))
      this.mark(transferId, 'receiving')
    } else if (action === 'pause') {
      check(['sending', 'receiving', 'queued', 'waiting'].includes(transfer.status), 'CONFLICT')
      this.mark(transferId, 'paused')
    } else if (action === 'resume') {
      check(['paused', 'failed'].includes(transfer.status), 'CONFLICT')
      this.mark(transferId, transfer.dir === 'in' ? 'receiving' : 'queued')
    } else throw Error('INVALID')
  }
  async receive(pin, transferId, offset, chunk) {
    const transfer = this.job(transferId, pin, 'in')
    this.peer(pin, transfer.kind)
    check(transfer.status === 'receiving', 'CONFLICT')
    const remainingBytes = transfer.size - offset
    check(
      offset === transfer.offset &&
        (chunk.length === Math.min(protocol.chunk, remainingBytes) ||
          chunk.length === Math.min(protocol.batch, remainingBytes)),
      'OFFSET',
    )
    const partialFile = validateLocalPath(this.partialFilePath(transfer))
    const fileHandle = fs.openSync(partialFile, 'r+')
    try {
      check(fs.fstatSync(fileHandle).size >= offset, 'OFFSET')
      check(fs.writeSync(fileHandle, chunk, 0, chunk.length, offset) === chunk.length, 'SPACE')
      if (fs.fstatSync(fileHandle).size > offset + chunk.length)
        fs.ftruncateSync(fileHandle, offset + chunk.length)
      fs.fsyncSync(fileHandle)
    } finally {
      fs.closeSync(fileHandle)
    }
    this.progress(transferId, offset + chunk.length)
    if (offset + chunk.length === transfer.size) {
      this.mark(transferId, 'verifying')
      try {
        const hash = await hashFile(partialFile)
        this.peer(pin, transfer.kind)
        check(this.job(transferId).status === 'verifying', 'CANCELLED')
        if (hash !== transfer.sha || fs.statSync(partialFile).size !== transfer.size) {
          fs.truncateSync(partialFile)
          this.progress(transferId, 0)
          throw Error('INTEGRITY')
        }
        if (transfer.kind === 'link') parseWebLink(fs.readFileSync(partialFile, 'utf8'))
        if (transfer.kind === 'clipboard') validateClipboard(partialFile, transfer.name)
        const target =
          transfer.kind === 'file'
            ? availablePath(this.inbox, transfer.name)
            : path.join(this.cache, transfer.id + path.extname(transfer.name))
        this.run("UPDATE jobs SET file=?,status='publishing' WHERE id=?", target, transferId)
        fs.linkSync(partialFile, target)
        this.mark(transferId, 'done')
        fs.unlinkSync(partialFile)
      } catch (error) {
        if (['publishing', 'verifying'].includes(this.job(transferId).status))
          this.mark(transferId, 'failed', protocolErrorCode(error))
        throw error
      }
    }
    return this.job(transferId)
  }
  read(transfer, offset, chunkSize = protocol.chunk) {
    check(chunkSize === protocol.chunk || chunkSize === protocol.batch)
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= transfer.size, 'OFFSET')
    const fileHandle = fs.openSync(validateLocalPath(transfer.file), 'r')
    try {
      check(fs.fstatSync(fileHandle).size === transfer.size, 'INTEGRITY')
      const chunk = Buffer.alloc(Math.min(chunkSize, transfer.size - offset))
      check(fs.readSync(fileHandle, chunk, 0, chunk.length, offset) === chunk.length, 'INTEGRITY')
      return chunk
    } finally {
      fs.closeSync(fileHandle)
    }
  }
}
