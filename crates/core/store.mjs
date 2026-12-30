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
  async consume(id, action, perform) {
    const transfer = this.job(id, null, 'in')
    this.peer(transfer.pin, transfer.kind)
    check(['copy', 'openLink', 'discard', 'save'].includes(action))
    check(!this.consuming.has(id), 'BUSY')
    check(
      transfer.kind !== 'file' &&
        transfer.status === 'done' &&
        transfer.file &&
        fs.existsSync(transfer.file),
      'UNAVAILABLE',
    )
    this.consuming.add(id)
    try {
      validateLocalPath(transfer.file)
      check((await hashFile(transfer.file)) === transfer.sha, 'INTEGRITY')
      this.peer(transfer.pin, transfer.kind)
      check(this.job(id).file === transfer.file, 'DENIED')
      await perform(transfer)
      this.clearPrivate(transfer)
      const content = { copy: 'copied', save: 'saved', discard: 'declined', openLink: 'used' }[
        action
      ]
      this.contentState.set(id, content)
      return { content }
    } finally {
      this.consuming.delete(id)
    }
  }
  constructor(dir) {
    this.dir = dir
    this.inbox = path.join(dir, 'Inbox')
    this.cache = path.join(dir, 'Private')
    for (const d of [dir, this.inbox, this.cache]) {
      fs.mkdirSync(d, { recursive: true, mode: 0o700 })
      validateLocalPath(d, true)
    }
    this.db = new DatabaseSync(path.join(dir, 'bridge.sqlite'))
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    const version = this.one('pragma user_version').user_version
    check(version <= 1, 'VERSION')
    if (!version) this.db.exec(fs.readFileSync(new URL('001.sql', import.meta.url), 'utf8'))
    if (version) prepareUpgrade(this)
    else this.setting('profile:1.1', '1')
    reconcileRecovery(this)
    this.run("UPDATE jobs SET status='queued' WHERE dir='out' AND status IN ('sending','waiting')")
    this.run("UPDATE jobs SET status='receiving' WHERE status='verifying'")
    for (const transfer of this.all("SELECT * FROM jobs WHERE status='publishing'")) {
      const part = this.part(transfer)
      const same =
        fs.existsSync(transfer.file) &&
        fs.existsSync(part) &&
        fs.statSync(part, { bigint: true }).ino === fs.statSync(transfer.file, { bigint: true }).ino
      this.mark(transfer.id, same ? 'done' : 'receiving')
      if (same) fs.unlinkSync(part)
    }
    for (const transfer of this.all(
      "SELECT * FROM jobs WHERE kind!='file' AND status IN ('done','cancelled','denied')",
    ))
      this.clearPrivate(transfer)
  }
  one(q, ...args) {
    return this.db.prepare(q).get(...args)
  }
  all(q, ...args) {
    return this.db.prepare(q).all(...args)
  }
  run(q, ...args) {
    return this.db.prepare(q).run(...args)
  }
  setting(k, value) {
    if (value !== undefined) this.run('INSERT OR REPLACE INTO settings VALUES(?,?)', k, value)
    return this.one('SELECT value FROM settings WHERE key=?', k)?.value
  }
  peer(pin, permission) {
    const p = this.one('SELECT * FROM peers WHERE pin=?', pin)
    check(p, 'DENIED')
    p.permissions = JSON.parse(p.permissions)
    if (permission) check(p.permissions.includes(permission), 'DENIED')
    return p
  }
  addPeer(p) {
    check(!this.one('SELECT 1 FROM peers WHERE pin=?', p.pin), 'CONFLICT')
    this.run(
      'INSERT INTO peers VALUES(?,?,?,?,?)',
      p.pin,
      validateFileName(p.name),
      p.host ?? null,
      p.port ?? null,
      '["file"]',
    )
  }
  job(id, pin, dir) {
    const transfer = this.one('SELECT * FROM jobs WHERE id=?', id)
    check(transfer && (!pin || pin === transfer.pin) && (!dir || dir === transfer.dir), 'DENIED')
    return transfer
  }
  mark(id, status, error = null) {
    this.run('UPDATE jobs SET status=?,error=?,touched=? WHERE id=?', status, error, Date.now(), id)
  }
  progress(id, offset) {
    this.run('UPDATE jobs SET offset=?,touched=? WHERE id=?', offset, Date.now(), id)
  }
  insert(pin, proposal, dir, file, status) {
    this.peer(pin, proposal.kind)
    check(
      this.one("SELECT count(*) n FROM jobs WHERE status NOT IN ('done','denied','cancelled')").n <
        128,
      'BUSY',
    )
    this.run(
      'INSERT INTO jobs(id,pin,dir,kind,name,size,sha,file,status,touched) VALUES(?,?,?,?,?,?,?,?,?,?)',
      proposal.id,
      pin,
      dir,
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
    this.insert(pin, proposal, 'out', file, 'queued')
    return proposal.id
  }
  incoming(pin, data, allowAuto = true) {
    const proposal = validateOffer(data)
    this.peer(pin, proposal.kind)
    const old = this.one('SELECT * FROM jobs WHERE id=?', proposal.id)
    if (old) {
      check(
        old.pin === pin &&
          old.dir === 'in' &&
          old.sha === proposal.sha &&
          old.size === proposal.size &&
          old.name === proposal.name &&
          old.kind === proposal.kind,
        'CONFLICT',
      )
    } else {
      this.insert(pin, proposal, 'in', null, 'pending')
      if (allowAuto && proposal.kind === 'file' && this.setting('auto:' + pin) === this.inbox)
        this.change(proposal.id, 'accept')
    }
    return this.job(proposal.id)
  }
  autoAccept(pin, enabled) {
    this.peer(pin, 'file')
    check(typeof enabled === 'boolean')
    this.setting('auto:' + pin, enabled ? this.inbox : '')
  }
  part(transfer) {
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
  change(id, action) {
    const transfer = this.job(id)
    check(!finalStates.includes(transfer.status), 'CONFLICT')
    if (['denied', 'cancelled'].includes(action)) {
      this.mark(id, action)
      if (transfer.dir === 'in' && fs.existsSync(this.part(transfer)))
        fs.unlinkSync(this.part(transfer))
      this.clearPrivate(transfer)
      return
    }
    this.peer(transfer.pin, transfer.kind)
    if (action === 'accept') {
      check(transfer.dir === 'in' && transfer.status === 'pending', 'CONFLICT')
      const file = this.part(transfer)
      validateLocalPath(path.dirname(file), true)
      const disk = fs.statfsSync(path.dirname(file))
      check(disk.bavail * disk.bsize >= transfer.size + 16 * 1024 * 1024, 'SPACE')
      fs.closeSync(fs.openSync(file, 'wx', 0o600))
      this.mark(id, 'receiving')
    } else if (action === 'pause') {
      check(['sending', 'receiving', 'queued', 'waiting'].includes(transfer.status), 'CONFLICT')
      this.mark(id, 'paused')
    } else if (action === 'resume') {
      check(['paused', 'failed'].includes(transfer.status), 'CONFLICT')
      this.mark(id, transfer.dir === 'in' ? 'receiving' : 'queued')
    } else throw Error('INVALID')
  }
  async receive(pin, id, offset, b) {
    const transfer = this.job(id, pin, 'in')
    this.peer(pin, transfer.kind)
    check(transfer.status === 'receiving', 'CONFLICT')
    const remaining = transfer.size - offset
    check(
      offset === transfer.offset &&
        (b.length === Math.min(protocol.chunk, remaining) ||
          b.length === Math.min(protocol.batch, remaining)),
      'OFFSET',
    )
    const file = validateLocalPath(this.part(transfer))
    const fd = fs.openSync(file, 'r+')
    try {
      check(fs.fstatSync(fd).size >= offset, 'OFFSET')
      check(fs.writeSync(fd, b, 0, b.length, offset) === b.length, 'SPACE')
      if (fs.fstatSync(fd).size > offset + b.length) fs.ftruncateSync(fd, offset + b.length)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    this.progress(id, offset + b.length)
    if (offset + b.length === transfer.size) {
      this.mark(id, 'verifying')
      try {
        const hash = await hashFile(file)
        this.peer(pin, transfer.kind)
        check(this.job(id).status === 'verifying', 'CANCELLED')
        if (hash !== transfer.sha || fs.statSync(file).size !== transfer.size) {
          fs.truncateSync(file)
          this.progress(id, 0)
          throw Error('INTEGRITY')
        }
        if (transfer.kind === 'link') parseWebLink(fs.readFileSync(file, 'utf8'))
        if (transfer.kind === 'clipboard') validateClipboard(file, transfer.name)
        const target =
          transfer.kind === 'file'
            ? availablePath(this.inbox, transfer.name)
            : path.join(this.cache, transfer.id + path.extname(transfer.name))
        this.run("UPDATE jobs SET file=?,status='publishing' WHERE id=?", target, id)
        fs.linkSync(file, target)
        this.mark(id, 'done')
        fs.unlinkSync(file)
      } catch (e) {
        if (['publishing', 'verifying'].includes(this.job(id).status))
          this.mark(id, 'failed', protocolErrorCode(e))
        throw e
      }
    }
    return this.job(id)
  }
  read(transfer, offset, limit = protocol.chunk) {
    check(limit === protocol.chunk || limit === protocol.batch)
    check(Number.isSafeInteger(offset) && offset >= 0 && offset <= transfer.size, 'OFFSET')
    const fd = fs.openSync(validateLocalPath(transfer.file), 'r')
    try {
      check(fs.fstatSync(fd).size === transfer.size, 'INTEGRITY')
      const b = Buffer.alloc(Math.min(limit, transfer.size - offset))
      check(fs.readSync(fd, b, 0, b.length, offset) === b.length, 'INTEGRITY')
      return b
    } finally {
      fs.closeSync(fd)
    }
  }
}
