import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { check, isTransferId } from '../core/guard.mjs'
const execFileAsync = promisify(execFile)
const pointers = new WeakMap()
const sessions = new WeakMap()
const recentCommands = new WeakMap()
const playbackInProgress = new WeakSet()
const helperPath = (name) => fileURLToPath(new URL(name, import.meta.url))
const textOnly = process.platform === 'darwin'
const inputHelper = helperPath(textOnly ? 'TextEditSession' : 'Controller.exe')
const mediaCommands = { toggle: 'playpause', next: 'next track', previous: 'previous track' }
const volumeOperations = ['louder', 'quieter', 'mute', 'volume']
const slideCommands = {
  start: 'start front document',
  next: 'show next',
  previous: 'show previous',
  exit: 'stop front document',
  status: 'get name of front document',
}
export async function controlPlayback(mode, operation, expectedPlayer) {
  check(
    expectedPlayer === undefined ||
      (typeof expectedPlayer === 'string' && /^[0-9a-f]{64}$/.test(expectedPlayer)),
  )
  check(
    (mode === 'media'
      ? ['toggle', 'next', 'previous', 'status', 'forward', 'rewind', ...volumeOperations]
      : ['start', 'next', 'previous', 'exit', 'black', 'status', 'preview']
    ).includes(operation),
  )
  if (process.platform === 'win32') {
    if (mode === 'media' && volumeOperations.includes(operation)) {
      const result = await execFileAsync(helperPath('Volume.exe'), [operation], {
        windowsHide: true,
        timeout: 3000,
      })
      return JSON.parse(result.stdout)
    }
    try {
      if (mode === 'presentation') {
        const result = await execFileAsync(helperPath('Presentation.exe'), [operation], {
          windowsHide: true,
          timeout: 5000,
        })
        return JSON.parse(result.stdout)
      }
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NonInteractive',
          '-NoProfile',
          '-File',
          helperPath('media.ps1'),
          mode,
          operation,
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
  check(operation !== 'preview', 'UNSUPPORTED')
  check(process.platform === 'darwin', 'UNAVAILABLE')
  if (mode === 'media' && volumeOperations.includes(operation)) {
    const action = {
      mute: 'set volume output muted not (output muted of (get volume settings))',
      volume: '',
      louder: 'set volume output volume ((output volume of (get volume settings)) + 5)',
      quieter: 'set volume output volume ((output volume of (get volume settings)) - 5)',
    }[operation]
    const reply = (
      await execFileAsync('/usr/bin/osascript', [
        '-e',
        action +
          '\nreturn {output volume of (get volume settings),output muted of (get volume settings)}',
      ])
    ).stdout.split(',')
    return { volume: Number(reply[0]), muted: reply[1].trim() === 'true' }
  }
  const application = mode === 'media' ? 'Music' : 'Keynote'
  const playbackCommand = mode === 'media' ? mediaCommands[operation] : slideCommands[operation]
  check(playbackCommand, 'UNAVAILABLE')
  const script = `if application "${application}" is not running then error "unavailable"
tell application "${application}"
${mode === 'media' ? 'set targetName to name of current track' : 'if not frontmost then error "focus"\\nset targetName to name of front document'.replace('\\n', '\n')}
${playbackCommand}
return targetName
end tell`
  return {
    name: (
      await execFileAsync('/usr/bin/osascript', ['-e', script], { timeout: 4500 })
    ).stdout.trim(),
  }
}
async function pointAtSlide(peer, pin, { x, y }) {
  check([x, y].every((value) => Number.isInteger(value) && value >= 0 && value <= 1000))
  check(process.platform === 'win32', 'UNSUPPORTED')
  pointers.get(peer)?.child.kill()
  const child = spawn(helperPath('Companion.exe'), ['pointer', String(x), String(y)], {
    windowsHide: false,
    timeout: 3500,
  })
  pointers.set(peer, { child, pin })
  return new Promise((resolve, reject) => {
    const closed = () => {
      if (pointers.get(peer)?.child === child) pointers.delete(peer)
      reject(Error('FOCUS'))
    }
    child.once('error', closed)
    child.once('exit', closed)
    child.stdout.once('data', () => resolve({ pointed: true }))
  })
}
export function stopControlSession(peer, pin) {
  const pointer = pointers.get(peer)
  if (pointer && (!pin || pin === pointer.pin)) pointer.child.kill()
  const session = sessions.get(peer)
  if (!session || (pin && pin !== session.pin)) return
  sessions.delete(peer)
  clearTimeout(session.timeout)
  peer.controlState = null
  session.child?.stdin.end('stop\n')
  for (const resolveCommand of session.waiting) resolveCommand('closed')
}
function resetSessionTimeout(peer, session, timeoutMs) {
  clearTimeout(session.timeout)
  session.timeout = setTimeout(() => stopControlSession(peer), timeoutMs)
}
export function respondToControlRequest(peer, requestId, accept) {
  const session = sessions.get(peer)
  check(session && session.id === requestId && !session.child, 'EXPIRED')
  if (!accept) return stopControlSession(peer)
  peer.peer(session.pin, 'input')
  const child = (session.child = spawn(inputHelper, [session.name], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: false,
  }))
  const onHelperClosed = () => {
    if (sessions.get(peer) === session) stopControlSession(peer)
  }
  child.on('error', onHelperClosed)
  child.on('exit', onHelperClosed)
  child.stdin.on('error', onHelperClosed)
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (sessions.get(peer) !== session) return
    if (line === 'ready') {
      peer.controlState.status = 'active'
      resetSessionTimeout(peer, session, 3200)
    } else session.waiting.shift()?.(line)
  })
}
export async function handleRemoteCommand(peer, pin, mode, command) {
  const remotePeer = peer.peer(pin, mode)
  check(
    isTransferId(command.id) &&
      Number.isFinite(command.at) &&
      Math.abs(Date.now() - command.at) < 3000,
    'EXPIRED',
  )
  const commandTimes = recentCommands.get(peer) || new Map()
  recentCommands.set(peer, commandTimes)
  for (const [commandId, receivedAt] of commandTimes)
    if (receivedAt < Date.now() - 6000) commandTimes.delete(commandId)
  check(commandTimes.size < 400 && !commandTimes.has(command.id), 'CONFLICT')
  commandTimes.set(command.id, Date.now())
  if (mode !== 'input') {
    const preview = mode === 'presentation' && command.op === 'preview'
    if (preview) peer.peer(pin, 'presenter')
    // Do not queue a second keypress behind a slow player.
    check(!playbackInProgress.has(peer), 'BUSY')
    playbackInProgress.add(peer)
    try {
      const result =
        mode === 'presentation' && command.op === 'laser'
          ? await pointAtSlide(peer, pin, command)
          : await controlPlayback(mode, command.op, command.player)
      peer.peer(pin, mode)
      if (preview) peer.peer(pin, 'presenter')
      return result
    } finally {
      playbackInProgress.delete(peer)
    }
  }
  check(process.platform === 'win32' || textOnly, 'UNSUPPORTED')
  const session = sessions.get(peer)
  if (command.op === 'request') {
    check(existsSync(inputHelper), 'UNSUPPORTED')
    check(!session, 'BUSY')
    const pendingSession = {
      pin,
      id: command.id,
      name: remotePeer.name,
      waiting: [],
      last: Date.now(),
    }
    sessions.set(peer, pendingSession)
    resetSessionTimeout(peer, pendingSession, 30000)
    peer.controlState = { pin, id: command.id, name: remotePeer.name, status: 'pending' }
    return { status: 'pending', textOnly }
  }
  check(session && pin === session.pin && command.session === session.id, 'DENIED')
  if (command.op === 'stop') {
    stopControlSession(peer, pin)
    return { status: 'ended' }
  }
  if (command.op === 'heartbeat' && peer.controlState.status === 'pending')
    return { status: 'pending' }
  check(
    peer.controlState.status === 'active' && session.child && session.waiting.length < 4,
    'DENIED',
  )
  if (textOnly) check(['heartbeat', 'text'].includes(command.op), 'UNSUPPORTED')
  check(['heartbeat', 'tap', 'right', 'move', 'down', 'up', 'text', 'scroll'].includes(command.op))
  let helperCommand = command.op
  const validateDelta = (distance) => {
    check(Number.isInteger(distance) && Math.abs(distance) <= 500)
    return distance
  }
  if (command.op === 'move')
    helperCommand += ' ' + validateDelta(command.x) + ' ' + validateDelta(command.y)
  if (command.op === 'scroll') helperCommand += ' ' + validateDelta(command.y)
  if (command.op === 'text') {
    check(
      typeof command.text === 'string' &&
        command.text.length <= 128 &&
        !/[\x00-\x1f]/.test(command.text),
    )
    helperCommand += ' ' + Buffer.from(command.text).toString('base64')
  }
  if (command.op !== 'heartbeat') session.last = Date.now()
  if (Date.now() - session.last > 60000) {
    stopControlSession(peer)
    throw Error('EXPIRED')
  }
  resetSessionTimeout(peer, session, 3200)
  const helperReply = await new Promise((resolve) => {
    session.waiting.push(resolve)
    session.child.stdin.write(helperCommand + '\n')
  })
  check(helperReply === 'ok', 'DENIED')
  return { status: 'active', textOnly }
}
