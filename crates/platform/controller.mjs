import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { check, isTransferId } from '../core/guard.mjs'
const run = promisify(execFile)
const sessions = new WeakMap()
const recentCommands = new WeakMap()
const playbackInProgress = new WeakSet()
const helperPath = (name) => fileURLToPath(new URL(name, import.meta.url))
const textOnly = process.platform === 'darwin'
const inputHelper = helperPath(textOnly ? 'TextEditSession' : 'Controller.exe')
const media = { toggle: 'playpause', next: 'next track', previous: 'previous track' }
const audioOps = ['louder', 'quieter', 'mute', 'volume']
const slides = {
  start: 'start front document',
  next: 'show next',
  previous: 'show previous',
  exit: 'stop front document',
  status: 'get name of front document',
}
export async function controlPlayback(mode, op, expectedPlayer) {
  check(
    expectedPlayer === undefined ||
      (typeof expectedPlayer === 'string' && /^[0-9a-f]{64}$/.test(expectedPlayer)),
  )
  check(
    (mode === 'media'
      ? ['toggle', 'next', 'previous', 'status', 'forward', 'rewind', ...audioOps]
      : ['start', 'next', 'previous', 'exit', 'black', 'status']
    ).includes(op),
  )
  if (process.platform === 'win32') {
    if (mode === 'media' && audioOps.includes(op)) {
      const result = await run(helperPath('Volume.exe'), [op], { windowsHide: true, timeout: 3000 })
      return JSON.parse(result.stdout)
    }
    try {
      if (mode === 'presentation') {
        const result = await run(helperPath('Presentation.exe'), [op], {
          windowsHide: true,
          timeout: 5000,
        })
        return JSON.parse(result.stdout)
      }
      const { stdout } = await run(
        'powershell.exe',
        [
          '-NonInteractive',
          '-NoProfile',
          '-File',
          helperPath('media.ps1'),
          mode,
          op,
          ...(expectedPlayer ? [expectedPlayer] : []),
        ],
        { windowsHide: true, timeout: 7000 },
      )
      return JSON.parse(stdout.replace(/^\uFEFF/, ''))
    } catch (error) {
      const reason = error.stderr?.split(/\r?\n/)[0]?.trim()
      if (reason === 'focus') throw Error('FOCUS')
      if (['no player', 'window'].includes(reason)) throw Error('NO_TARGET')
      if (['unsupported', 'player refused'].includes(reason)) throw Error('UNSUPPORTED')
      throw Error('UNAVAILABLE')
    }
  }
  check(process.platform === 'darwin', 'UNAVAILABLE')
  if (mode === 'media' && audioOps.includes(op)) {
    const action = {
      mute: 'set volume output muted not (output muted of (get volume settings))',
      volume: '',
      louder: 'set volume output volume ((output volume of (get volume settings)) + 5)',
      quieter: 'set volume output volume ((output volume of (get volume settings)) - 5)',
    }[op]
    const reply = (
      await run('/usr/bin/osascript', [
        '-e',
        action +
          '\nreturn {output volume of (get volume settings),output muted of (get volume settings)}',
      ])
    ).stdout.split(',')
    return { volume: Number(reply[0]), muted: reply[1].trim() === 'true' }
  }
  const app = mode === 'media' ? 'Music' : 'Keynote'
  const cmd = mode === 'media' ? media[op] : slides[op]
  check(cmd, 'UNAVAILABLE')
  const script = `if application "${app}" is not running then error "unavailable"
tell application "${app}"
${mode === 'media' ? 'set targetName to name of current track' : 'if not frontmost then error "focus"\\nset targetName to name of front document'.replace('\\n', '\n')}
${cmd}
return targetName
end tell`
  return {
    name: (await run('/usr/bin/osascript', ['-e', script], { timeout: 4500 })).stdout.trim(),
  }
}
export function stop(peer, pin) {
  const session = sessions.get(peer)
  if (!session || (pin && pin !== session.pin)) return
  sessions.delete(peer)
  clearTimeout(session.timeout)
  peer.controlState = null
  session.child?.stdin.end('stop\n')
  for (const cb of session.waiting) cb('closed')
}
function expireSession(p, s, ms) {
  clearTimeout(s.timeout)
  s.timeout = setTimeout(() => stop(p), ms)
}
export function respondToControlRequest(peer, id, accept) {
  const s = sessions.get(peer)
  check(s && s.id === id && !s.child, 'EXPIRED')
  if (!accept) return stop(peer)
  peer.peer(s.pin, 'input')
  const child = (s.child = spawn(inputHelper, [s.name], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: false,
  }))
  const close = () => {
    if (sessions.get(peer) === s) stop(peer)
  }
  child.on('error', close)
  child.on('exit', close)
  child.stdin.on('error', close)
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (sessions.get(peer) !== s) return
    if (line === 'ready') {
      peer.controlState.status = 'active'
      expireSession(peer, s, 3200)
    } else s.waiting.shift()?.(line)
  })
}
export async function handleRemoteCommand(peer, pin, mode, command) {
  const p = peer.peer(pin, mode)
  check(
    isTransferId(command.id) &&
      Number.isFinite(command.at) &&
      Math.abs(Date.now() - command.at) < 3000,
    'EXPIRED',
  )
  const cache = recentCommands.get(peer) || new Map()
  recentCommands.set(peer, cache)
  for (const [id, at] of cache) if (at < Date.now() - 6000) cache.delete(id)
  check(cache.size < 400 && !cache.has(command.id), 'CONFLICT')
  cache.set(command.id, Date.now())
  if (mode !== 'input') {
    // Do not queue a second keypress behind a slow player.
    check(!playbackInProgress.has(peer), 'BUSY')
    playbackInProgress.add(peer)
    try {
      const result = await controlPlayback(mode, command.op, command.player)
      peer.peer(pin, mode)
      return result
    } finally {
      playbackInProgress.delete(peer)
    }
  }
  check(process.platform === 'win32' || textOnly, 'UNSUPPORTED')
  const s = sessions.get(peer)
  if (command.op === 'request') {
    check(existsSync(inputHelper), 'UNSUPPORTED')
    check(!s, 'BUSY')
    const state = { pin, id: command.id, name: p.name, waiting: [], last: Date.now() }
    sessions.set(peer, state)
    expireSession(peer, state, 30000)
    peer.controlState = { pin, id: command.id, name: p.name, status: 'pending' }
    return { status: 'pending', textOnly }
  }
  check(s && pin === s.pin && command.session === s.id, 'DENIED')
  if (command.op === 'stop') {
    stop(peer, pin)
    return { status: 'ended' }
  }
  if (command.op === 'heartbeat' && peer.controlState.status === 'pending')
    return { status: 'pending' }
  check(peer.controlState.status === 'active' && s.child && s.waiting.length < 4, 'DENIED')
  if (textOnly) check(['heartbeat', 'text'].includes(command.op), 'UNSUPPORTED')
  check(['heartbeat', 'tap', 'right', 'move', 'down', 'up', 'text', 'scroll'].includes(command.op))
  let line = command.op
  const delta = (x) => {
    check(Number.isInteger(x) && Math.abs(x) <= 500)
    return x
  }
  if (command.op === 'move') line += ' ' + delta(command.x) + ' ' + delta(command.y)
  if (command.op === 'scroll') line += ' ' + delta(command.y)
  if (command.op === 'text') {
    check(
      typeof command.text === 'string' &&
        command.text.length <= 128 &&
        !/[\x00-\x1f]/.test(command.text),
    )
    line += ' ' + Buffer.from(command.text).toString('base64')
  }
  if (command.op !== 'heartbeat') s.last = Date.now()
  if (Date.now() - s.last > 60000) {
    stop(peer)
    throw Error('EXPIRED')
  }
  expireSession(peer, s, 3200)
  const result = await new Promise((resolve) => {
    s.waiting.push(resolve)
    s.child.stdin.write(line + '\n')
  })
  check(result === 'ok', 'DENIED')
  return { status: 'active', textOnly }
}
