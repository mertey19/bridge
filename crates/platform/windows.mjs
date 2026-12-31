import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { check, isTransferId, validateLocalPath } from '../core/guard.mjs'
import { validateClipboardBytes } from '../core/clipboard.mjs'

const companion = fileURLToPath(new URL('Companion.exe', import.meta.url))
export const windows = process.platform === 'win32' && process.env.BRIDGE_TAURI === '1'

function checkPacket(packet) {
  check(packet.length > 1 && (packet[0] === 0 || packet[0] === 1))
  check(packet.length <= (packet[0] ? 4194304 : 262144) + 1, 'TOO_LARGE')
  validateClipboardBytes(packet.subarray(1), packet[0] ? 'copy.png' : 'copy.txt')
}

export function startClipboard(
  peer,
  pin,
  launch = () => spawn(companion, ['watch'], { windowsHide: true }),
) {
  check(peer.peer(pin, 'clipboard').port, 'UNSUPPORTED')
  peer.liveClipboard?.stop()
  const worker = launch()
  const lines = createInterface({ input: worker.stdout })
  const controller = new AbortController()
  const expires = Date.now() + 900000
  const timer = setTimeout(stop, 900000)
  let writing,
    sending = false
  function stop() {
    if (controller.signal.aborted) return
    if (peer.liveClipboard === session) peer.liveClipboard = null
    clearTimeout(timer)
    controller.abort()
    lines.close()
    worker.kill()
    writing?.(false)
  }
  const session = (peer.liveClipboard = {
    pin,
    expires,
    token: randomUUID(),
    stop,
    accepts(sender) {
      return sender === pin && session === peer.liveClipboard && expires > Date.now()
    },
    receive(sender, token, packet) {
      check(this.accepts(sender) && token === this.token, 'DENIED')
      peer.peer(pin, 'clipboard')
      check(!writing, 'BUSY')
      checkPacket(packet)
      return new Promise((resolve, reject) => {
        const deadline = setTimeout(stop, 3500)
        writing = (ok) => {
          clearTimeout(deadline)
          writing = null
          if (ok) resolve()
          else reject(Error('UNAVAILABLE'))
        }
        worker.stdin.write(packet.toString('base64') + '\n')
      })
    },
  })
  worker.once('error', stop)
  worker.once('exit', stop)
  worker.stdin.on('error', stop)
  lines.on('line', async (line) => {
    if (line === 'ready') return
    if (!line.startsWith('copy ')) return writing?.(line === 'ok')
    if (sending || !session.accepts(pin)) return
    sending = true
    try {
      const packet = Buffer.from(line.slice(5), 'base64')
      checkPacket(packet)
      const { signal } = controller
      const remote = await peer.call(pin, 'hello', {}, false, signal)
      if (
        !session.accepts(pin) ||
        !remote.permissions?.includes('clipboard') ||
        !isTransferId(remote.clipboardSession)
      )
        return
      peer.peer(pin, 'clipboard')
      await peer.call(pin, 'clipboardSync/' + remote.clipboardSession, packet, false, signal)
    } catch {
      // A missed copy must never be replayed after reconnecting.
    } finally {
      sending = false
    }
  })
  return session
}

export async function registerExplorer(enabled) {
  check(windows, 'UNSUPPORTED')
  await promisify(execFile)(companion, ['register', enabled ? 'on' : 'off'], {
    windowsHide: true,
    timeout: 4500,
  })
}

export function explorerQueue(profile) {
  const folder = path.join(profile, 'Selections')
  let current,
    busy = false
  return {
    peek() {
      if (!fs.existsSync(folder)) return
      validateLocalPath(folder, true)
      if (current && fs.existsSync(current.source)) return { id: current.id, file: current.file }
      for (const name of fs.readdirSync(folder)) {
        if (!name.endsWith('.selection')) continue
        const id = name.slice(0, -10)
        if (!isTransferId(id)) continue
        const source = path.join(folder, name)
        const stat = fs.lstatSync(source)
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192) continue
        const file = fs.readFileSync(source, 'utf8')
        if (!/^[a-z]:\\[^:\0\r\n]+$/i.test(file)) continue
        current = { id, file, source }
        return { id, file }
      }
    },
    async decide(peer, id, pin, accept) {
      check(!busy && current && current.id === id, 'EXPIRED')
      busy = true
      try {
        if (accept === true) {
          const file = validateLocalPath(current.file)
          check(fs.lstatSync(file).nlink === 1, 'DENIED')
          peer.peer(pin, 'file')
          check(path.dirname(file).toLowerCase() !== peer.cache.toLowerCase(), 'DENIED')
          await peer.queue(pin, file)
          peer.setting('last', pin)
        }
        fs.unlinkSync(current.source)
        current = null
      } finally {
        busy = false
      }
    },
  }
}

export function fileNotifications(peer) {
  const notified = new Set()
  let active
  function close() {
    active?.child.kill()
    active = null
  }
  function update(enabled) {
    if (!enabled) return close()
    const pending = peer.all(
      "SELECT id,pin,name,size FROM jobs WHERE dir='in' AND kind='file' AND status='pending' ORDER BY touched",
    )
    const ids = new Set(pending.map((job) => job.id))
    for (const id of notified) if (!ids.has(id)) notified.delete(id)
    if (active && !ids.has(active.id)) close()
    if (active) return
    const job = pending.find((job) => !notified.has(job.id))
    if (!job) return
    const { id, pin, name, size } = job
    notified.add(id)
    const sender = peer.peer(pin, 'file').name
    const child = spawn(companion, ['notify'], { windowsHide: false, timeout: 32000 })
    active = { id, child }
    const finish = () => {
      if (active?.child === child) active = null
    }
    child.once('error', finish)
    child.once('close', finish)
    child.stdin.on('error', finish)
    child.stdin.end(
      [sender, name + ' (' + size.toLocaleString('en-US') + ' bytes)']
        .map((value) => Buffer.from(value).toString('base64'))
        .join('\n') + '\n',
    )
    createInterface({ input: child.stdout }).once('line', (decision) => {
      if (active?.child !== child || !['accept', 'denied'].includes(decision)) return
      try {
        peer.peer(pin, 'file')
        if (peer.job(id, pin, 'in').status === 'pending') peer.control(id, decision)
      } catch {
        /* The device or request may have gone away. */
      }
    })
  }
  return { update, close }
}
