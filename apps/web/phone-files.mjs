import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  availablePath,
  check,
  parseWebLink,
  validateFileName,
  validateLocalPath,
} from '../../crates/core/guard.mjs'
import { chunkSize, maxFile } from './phone-wire.mjs'

function message(text) {
  check(typeof text === 'string' && text.trim() && Buffer.byteLength(text) <= 8192, 'INVALID')
  return {
    id: randomUUID(),
    text,
    link: /^https?:/i.test(text) ? parseWebLink(text) : undefined,
  }
}

function summary({ id, name, size }) {
  return { id, name, size }
}
function discard(file) {
  fs.rmSync(file.path, { force: true })
}

export class PhoneFiles {
  incoming = []
  outgoing = []
  constructor(peer) {
    this.peer = peer
  }

  begin(name, size) {
    check(!this.partial && this.incoming.length < 8, 'BUSY')
    check(Number.isSafeInteger(size) && size >= 0 && size <= maxFile, 'TOO_LARGE')
    check(
      this.incoming.reduce((sum, item) => sum + item.size, 0) + size <= maxFile * 2,
      'TOO_LARGE',
    )
    const directory = validateLocalPath(this.peer.cache, true)
    const disk = fs.statfsSync(directory)
    check(disk.bavail * disk.bsize >= size + 16777216, 'SPACE')
    const id = randomUUID()
    const file = {
      id,
      name: validateFileName(name),
      size,
      path: path.join(directory, 'phone-' + id + '.part'),
      offset: 0,
    }
    fs.closeSync(fs.openSync(file.path, 'wx', 0o600))
    this.partial = file
    return { id }
  }

  append({ id, offset }, data) {
    const file = this.partial
    check(file && file.id === id && file.offset === offset, 'OFFSET')
    check(data.length === Math.min(chunkSize, file.size - offset), 'OFFSET')
    fs.appendFileSync(validateLocalPath(file.path), data)
    file.offset += data.length
    if (file.offset === file.size) {
      check(fs.statSync(file.path).size === file.size, 'INTEGRITY')
      this.partial = undefined
      this.incoming.push(file)
    }
    return { offset: file.offset }
  }

  cancel(id) {
    if (this.partial && this.partial.id === id) {
      discard(this.partial)
      this.partial = undefined
    }
  }

  review(id, accept) {
    const file = this.incoming.find((item) => item.id === id)
    check(file, 'EXPIRED')
    if (accept) {
      const target = availablePath(this.peer.inbox, file.name)
      fs.linkSync(validateLocalPath(file.path), target)
      this.saved = path.basename(target)
    }
    this.incoming = this.incoming.filter((item) => item.id !== id)
    discard(file)
  }

  offer(file, name, size) {
    check(this.outgoing.length < 8, 'BUSY')
    check(
      size <= maxFile &&
        this.outgoing.reduce((sum, item) => sum + item.size, 0) + size <= maxFile * 2,
      'TOO_LARGE',
    )
    const id = randomUUID()
    this.outgoing.push({ id, path: file, name: validateFileName(name), size })
    return { id }
  }

  read({ id, offset }) {
    const file = this.outgoing.find((item) => item.id === id)
    check(file, 'EXPIRED')
    check(
      Number.isSafeInteger(offset) && offset >= 0 && offset < file.size && offset % chunkSize === 0,
      'OFFSET',
    )
    const bytes = Buffer.alloc(Math.min(chunkSize, file.size - offset))
    const fd = fs.openSync(validateLocalPath(file.path), 'r')
    try {
      check(fs.readSync(fd, bytes, 0, bytes.length, offset) === bytes.length, 'INTEGRITY')
      return { data: bytes }
    } finally {
      fs.closeSync(fd)
    }
  }

  remove(id) {
    const file = this.outgoing.find((item) => item.id === id)
    check(file, 'EXPIRED')
    discard(file)
    this.outgoing = this.outgoing.filter((item) => item.id !== id)
  }
  fromPhone(text) {
    this.received = message(text)
  }
  toPhone(text) {
    this.sent = message(text)
  }
  forComputer() {
    return {
      incoming: this.incoming.map(summary),
      outgoing: this.outgoing.map(summary),
      received: this.received,
      saved: this.saved,
      sent: this.sent,
    }
  }
  forPhone() {
    return { files: this.outgoing.map(summary), message: this.sent }
  }
  clear() {
    for (const file of [
      ...this.incoming,
      ...this.outgoing,
      ...(this.partial ? [this.partial] : []),
    ]) {
      try {
        discard(file)
      } catch (error) {
        console.warn('Temporary phone file cleanup failed', error.code)
      }
    }
    this.partial = this.received = this.sent = this.saved = undefined
    this.incoming = []
    this.outgoing = []
  }
}
