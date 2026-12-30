import { beginRecovery, finishRecovery, restoreBackup, folderKey } from './recovery.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  hashFile,
  validateLocalPath,
  filenameKey,
  validateFileName,
  check,
  availablePath,
  protocol,
  isSha256,
  hashBytes,
} from './guard.mjs'

const reviewedPlans = new WeakMap(),
  busyPeers = new WeakSet()
function requireActiveShare(peer, pin) {
  peer.peer(pin, 'folder')
  const text = peer.setting('syncConfig:' + pin)
  check(text, 'DENIED')
  const shareConfig = JSON.parse(text)
  check(!shareConfig.paused, 'BUSY')
  validateLocalPath(shareConfig.dir, true)
  const stat = fs.statSync(shareConfig.dir, { bigint: true })
  check(shareConfig.ino === String(stat.ino) && shareConfig.dev === String(stat.dev), 'DENIED')
  return shareConfig
}
function assertShareUnchanged(peer, pin, shareConfig) {
  const now = requireActiveShare(peer, pin)
  check(now.rev === shareConfig.rev, 'CONFLICT')
}
function validateRelativePath(relativePath) {
  check(
    typeof relativePath === 'string' &&
      Buffer.byteLength(relativePath) <= 512 &&
      relativePath.length > 0,
  )
  const parts = relativePath.split('/')
  check(parts.length <= 16)
  for (const part of parts) check(validateFileName(part) === part, 'CONFLICT')
  return parts
}
function isIncluded(shareConfig, name) {
  const parts = validateRelativePath(name)
  return !parts.some((part) => shareConfig.exclude.includes(filenameKey(part)))
}
function resolveFile(shareConfig, name, create = false) {
  check(isIncluded(shareConfig, name), 'DENIED')
  const parts = validateRelativePath(name),
    base = parts.pop()
  let dir = validateLocalPath(shareConfig.dir, true)
  for (const part of parts) {
    const candidate = path.join(dir, part)
    if (create && !fs.existsSync(candidate)) {
      check(!fs.readdirSync(dir).some((n) => filenameKey(n) === filenameKey(part)), 'CONFLICT')
      fs.mkdirSync(candidate)
    }
    dir = validateLocalPath(candidate, true)
  }
  return path.join(dir, base)
}
function statRegularFile(file) {
  validateLocalPath(file)
  const stat = fs.statSync(file)
  check(stat.nlink === 1 && stat.size <= protocol.maxFile, 'DENIED')
  return stat
}
function conflictKey(shareConfig, name) {
  return 'conflict:' + folderKey(shareConfig.dir) + ':' + hashBytes(name)
}
async function scanShare(peer, pin, shareConfig) {
  const files = [],
    seen = new Set()
  let count = 0
  async function visit(directory, prefix) {
    assertShareUnchanged(peer, pin, shareConfig)
    for (const e of fs.readdirSync(validateLocalPath(directory, true), { withFileTypes: true })) {
      if (e.name.startsWith('.bridge-')) continue
      const name = prefix + e.name
      if (!isIncluded(shareConfig, name)) continue
      check(!e.isSymbolicLink(), 'DENIED')
      const key = filenameKey(name)
      check(!seen.has(key), 'CONFLICT')
      seen.add(key)
      check(++count <= 1024, 'TOO_LARGE')
      const file = path.join(directory, e.name)
      if (e.isDirectory()) {
        await visit(file, name + '/')
        continue
      }
      const stat = statRegularFile(file)
      const hash = await hashFile(file)
      const after = statRegularFile(file)
      check(stat.mtimeMs === after.mtimeMs && stat.size === after.size, 'CONFLICT')
      if (peer.setting(conflictKey(shareConfig, name)) === hash) continue
      files.push({ name, size: stat.size, sha: hash })
      check(files.length <= 256, 'TOO_LARGE')
    }
  }
  await visit(shareConfig.dir, '')
  assertShareUnchanged(peer, pin, shareConfig)
  return files.sort((a, b) => a.name.localeCompare(b.name, 'en'))
}
export async function serveShare(peer, pin, route, request, res) {
  const shareConfig = requireActiveShare(peer, pin)
  check(shareConfig.mode !== 'receive', 'DENIED')
  if (route === 'manifest') {
    const files = await scanShare(peer, pin, shareConfig)
    return {
      files,
      share: shareConfig.rev,
      canPropose: shareConfig.mode === 'both' && peer.peer(pin).permissions.includes('file'),
      complete: true,
      count: files.length,
      digest: hashBytes(JSON.stringify(files)),
    }
  }
  check(route === 'block' && request.share === shareConfig.rev, 'DENIED')
  const file = resolveFile(shareConfig, request.name)
  const stat = statRegularFile(file)
  check(Number.isSafeInteger(request.offset) && request.offset >= 0 && request.offset < stat.size)
  const buffer = peer.read({ file, size: stat.size }, request.offset)
  res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
  res.end(buffer)
}
function saveCommonHash(peer, pin, name, hash) {
  peer.run('INSERT OR REPLACE INTO sync VALUES(?,?,?)', pin, name, hash)
  peer.setting('verified:' + pin + ':' + hashBytes(name), hash)
}
async function planChanges(peer, pin, shareConfig, allowRemove) {
  check(shareConfig.mode !== 'source', 'DENIED')
  const local = await scanShare(peer, pin, shareConfig)
  const { files: list, share, complete, count, digest } = await peer.call(pin, 'manifest')
  if (complete !== undefined || count !== undefined || digest !== undefined)
    check(
      complete === true &&
        Array.isArray(list) &&
        count === list.length &&
        digest === hashBytes(JSON.stringify(list)),
      'INTEGRITY',
    )
  assertShareUnchanged(peer, pin, shareConfig)
  check(
    typeof share === 'string' && share.length === 36 && Array.isArray(list) && list.length <= 256,
  )
  const history = new Map(
    peer
      .all('SELECT path,hash FROM sync WHERE pair=?', pin)
      .map((change) => [change.path, change.hash]),
  )
  const sameRemoteShare = peer.setting('source:' + pin) === share
  const rows = [],
    common = [],
    seen = new Set()
  for (const entry of list) {
    const name = entry.name
    if (!isIncluded(shareConfig, name)) continue
    check(
      isSha256(entry.sha) &&
        Number.isSafeInteger(entry.size) &&
        entry.size >= 0 &&
        entry.size <= protocol.maxFile,
    )
    const key = filenameKey(name)
    check(!seen.has(key), 'CONFLICT')
    seen.add(key)
    const localEntry = local.find((x) => filenameKey(x.name) === key)
    const last = sameRemoteShare ? history.get(name) : null
    if (localEntry?.sha === entry.sha) {
      common.push([name, entry.sha])
      continue
    }
    if (!localEntry && last) {
      rows.push({
        op: shareConfig.mode === 'receive' ? 'restore' : 'choose',
        name,
        sha: entry.sha,
        size: entry.size,
        old: null,
      })
      continue
    }
    if (last === entry.sha && shareConfig.mode === 'receive') continue
    let protectedCopy
    if (localEntry) {
      const resolution = peer.setting('resolved:' + conflictKey(shareConfig, name))
      if (resolution) {
        const saved = JSON.parse(resolution)
        if (saved.sha === entry.sha && saved.copy && isIncluded(shareConfig, saved.copy)) {
          const file = resolveFile(shareConfig, saved.copy)
          if (fs.existsSync(file) && (await hashFile(file)) === saved.sha)
            protectedCopy = saved.copy
        }
      }
    }
    if (protectedCopy && shareConfig.mode === 'receive') continue
    const verified = peer.setting('verified:' + pin + ':' + hashBytes(name)) === last
    const outgoing = shareConfig.mode === 'both' && last === entry.sha && verified
    const op = !localEntry
      ? 'add'
      : last === localEntry.sha &&
          localEntry.name === name &&
          (shareConfig.mode === 'receive' || verified)
        ? 'replace'
        : outgoing
          ? 'outgoing'
          : 'conflict'
    rows.push({
      op,
      name,
      sha: entry.sha,
      size: entry.size,
      old: localEntry?.sha || null,
      protectedCopy,
    })
  }
  if (sameRemoteShare && allowRemove === true) {
    for (const entry of local) {
      if (!seen.has(filenameKey(entry.name)) && history.get(entry.name) === entry.sha)
        rows.push({ op: 'recover', name: entry.name, old: entry.sha })
    }
  }
  return {
    pin,
    rev: shareConfig.rev,
    share,
    rows,
    common,
    allowRemove: !!allowRemove,
    snapshot: hashBytes(
      JSON.stringify({ local, list, shareConfig, permissions: peer.peer(pin).permissions }),
    ),
  }
}
async function applyChanges(peer, pin, shareConfig, plan, decisions) {
  const { share, rows, common } = plan
  const items = []
  check(decisions && typeof decisions === 'object' && !Array.isArray(decisions))
  for (const [name, choice] of Object.entries(decisions)) {
    check(
      ['local', 'remote', 'both'].includes(choice) &&
        rows.some((row) => row.name === name && row.op === 'conflict'),
      'CONFLICT',
    )
  }
  if (peer.setting('source:' + pin) !== share) {
    peer.run('DELETE FROM sync WHERE pair=?', pin)
    peer.setting('source:' + pin, share)
  }
  for (const [name, hash] of common) saveCommonHash(peer, pin, name, hash)
  for (const change of rows) {
    assertShareUnchanged(peer, pin, shareConfig)
    if (change.op === 'outgoing') {
      items.push('↑ ' + change.name)
      continue
    }
    if (change.op === 'conflict') {
      const choice = Object.hasOwn(decisions, change.name) ? decisions[change.name] : 'both'
      if (choice === 'remote') {
        change.op = 'replace'
      } else if (choice === 'local' || change.protectedCopy) {
        items.push((choice === 'local' ? '↑ ' : '≠ ') + change.name)
        continue
      }
    }
    const destination = resolveFile(shareConfig, change.name, true)
    const dir = path.dirname(destination)
    if (change.op === 'recover') {
      statRegularFile(destination)
      check((await hashFile(destination)) === change.old, 'CONFLICT')
      assertShareUnchanged(peer, pin, shareConfig)
      const entry = beginRecovery(peer, shareConfig, change, destination)
      finishRecovery(peer, entry)
      peer.run('DELETE FROM sync WHERE pair=? AND path=?', pin, change.name)
      items.push('↶ ' + change.name)
      continue
    }
    const temp = path.join(dir, '.bridge-' + randomUUID())
    const stat = fs.statfsSync(dir)
    check(stat.bavail * stat.bsize >= change.size + 16777216, 'SPACE')
    const fd = fs.openSync(temp, 'wx', 0o600)
    let moved
    try {
      try {
        for (let offset = 0; offset < change.size; offset += protocol.chunk) {
          const block = await peer.call(pin, 'block', { share, name: change.name, offset }, true)
          assertShareUnchanged(peer, pin, shareConfig)
          check(block.length === Math.min(protocol.chunk, change.size - offset), 'INTEGRITY')
          check(fs.writeSync(fd, block) === block.length, 'SPACE')
        }
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      check((await hashFile(temp)) === change.sha, 'INTEGRITY')
      assertShareUnchanged(peer, pin, shareConfig)
      if (change.op === 'replace') {
        statRegularFile(destination)
        check((await hashFile(destination)) === change.old, 'CONFLICT')
        assertShareUnchanged(peer, pin, shareConfig)
        moved = beginRecovery(peer, shareConfig, change, destination, temp)
      }
      const target = availablePath(dir, path.basename(destination))
      check(change.op === 'conflict' || target === destination, 'CONFLICT')
      fs.linkSync(temp, target)
      if (change.op === 'conflict') {
        const copy = path.relative(shareConfig.dir, target).split(path.sep).join('/')
        peer.setting(conflictKey(shareConfig, copy), change.sha)
        peer.setting(
          'resolved:' + conflictKey(shareConfig, change.name),
          JSON.stringify({ copy, old: change.old, sha: change.sha }),
        )
      } else saveCommonHash(peer, pin, change.name, change.sha)
      fs.unlinkSync(temp)
      if (moved) finishRecovery(peer, moved)
      items.push((change.op === 'conflict' ? '≠ ' : '✓ ') + path.relative(shareConfig.dir, target))
    } catch (err) {
      if (moved && !fs.existsSync(destination)) {
        const backup = path.join(dir, moved.backup)
        if (fs.existsSync(backup)) {
          fs.linkSync(backup, destination)
          fs.unlinkSync(backup)
        }
      }
      throw err
    } finally {
      if (fs.existsSync(temp) && !fs.lstatSync(temp).isSymbolicLink()) fs.unlinkSync(temp)
    }
  }
  return { items }
}
// Advertise a revision in hello so idle peers can skip scanning unchanged folders.
export function watchShare(peer, pin) {
  const old = peer.watches.get(pin)
  old?.watcher?.close()
  peer.watches.delete(pin)
  reviewedPlans.delete(peer)
  const shareConfig = shareState(peer, pin)
  if (!shareConfig || shareConfig.paused) return
  const state = { rev: randomUUID(), checked: 0, count: null }
  peer.watches.set(pin, state)
  const invalidate = () => {
    state.rev = randomUUID()
    state.checked = 0
    state.count = null
  }
  try {
    requireActiveShare(peer, pin)
    state.watcher = fs.watch(shareConfig.dir, { recursive: true, persistent: false }, (_, name) => {
      if (!name || !path.basename(name).startsWith('.bridge-')) invalidate()
    })
    state.watcher.on('error', () => {
      state.watcher?.close()
      state.watcher = null
      invalidate()
    })
  } catch {
    state.watcher = null
  }
}
export function changeToken(peer, pin) {
  const state = peer.watches.get(pin)
  if (!state) return
  const shareConfig = shareState(peer, pin)
  if (shareConfig && shareConfig.mode !== 'receive' && !shareConfig.paused) return state.rev
}
export async function reconcileShare(peer, pin, remote) {
  const state = peer.watches.get(pin)
  if (!state || state.busy || busyPeers.has(peer)) return
  if (typeof remote !== 'string' || remote.length !== 36) {
    state.count = null
    state.checked = 0
    return
  }
  if (state.remote === remote && Date.now() - state.checked < 120000) return
  const rev = state.rev
  state.busy = true
  try {
    const shareConfig = requireActiveShare(peer, pin)
    if (shareConfig.mode === 'source') return
    const plan = await planChanges(peer, pin, shareConfig, false)
    if (rev === state.rev) {
      state.count = plan.rows.length
      state.checked = Date.now()
      state.remote = remote
    }
  } catch {
    state.count = null
    state.checked = 0
  } finally {
    state.busy = false
  }
}
export function shareState(peer, pin) {
  const data = peer.setting('syncConfig:' + pin)
  return data ? JSON.parse(data) : null
}
export async function manageShare(
  peer,
  {
    pin,
    folder,
    op,
    mode = 'both',
    exclude = [],
    allowRemove = false,
    restoreMissing = false,
    decisions = {},
  },
) {
  const approval = reviewedPlans.get(peer)
  reviewedPlans.delete(peer)
  peer.peer(pin, 'folder')
  const previous = shareState(peer, pin)
  if (op === 'reject') return { items: [] }
  if (op === 'pause' || op === 'resume') {
    check(previous, 'DENIED')
    previous.paused = op === 'pause'
    peer.setting('syncConfig:' + pin, JSON.stringify(previous))
    watchShare(peer, pin)
    return { items: [previous.paused ? 'Ⅱ' : '▶'] }
  }
  check(!busyPeers.has(peer), 'BUSY')
  if (op === 'select') {
    check(path.isAbsolute(folder) && path.parse(folder).root !== path.resolve(folder))
    const dir = validateLocalPath(folder, true)
    for (const [a, b] of [
      [dir, peer.dir],
      [peer.dir, dir],
    ]) {
      const relativePath = path.relative(a, b)
      check(
        relativePath === '..' ||
          relativePath.startsWith('..' + path.sep) ||
          path.isAbsolute(relativePath),
        'DENIED',
      )
    }
    check(
      ['both', 'source', 'receive'].includes(mode) &&
        Array.isArray(exclude) &&
        exclude.length <= 64,
    )
    const stat = fs.statSync(dir, { bigint: true })
    const next = {
      dir,
      mode,
      exclude: exclude.map((x) => filenameKey(validateFileName(x))),
      ino: String(stat.ino),
      dev: String(stat.dev),
      paused: false,
    }
    if (
      previous &&
      Object.keys(next).every((k) => JSON.stringify(previous[k]) === JSON.stringify(next[k]))
    )
      return { items: ['✓ ' + dir] }
    peer.run('DELETE FROM sync WHERE pair=?', pin)
    peer.setting('syncConfig:' + pin, JSON.stringify({ ...next, rev: randomUUID() }))
    watchShare(peer, pin)
    return { items: ['✓ ' + dir] }
  }
  const shareConfig = requireActiveShare(peer, pin)
  check(path.resolve(folder) === shareConfig.dir, 'DENIED')
  if (op === 'undo') return restoreBackup(peer, { folder: shareConfig.dir })
  check(op === 'preview' || op === 'apply')
  busyPeers.add(peer)
  try {
    if (op === 'apply') check(approval, 'CONFLICT')
    const plan = await planChanges(peer, pin, shareConfig, allowRemove)
    const snapshot = hashBytes(JSON.stringify(plan))
    if (op === 'preview') {
      reviewedPlans.set(peer, snapshot)
      return {
        items: plan.rows.length
          ? plan.rows.map(
              (change) =>
                ({
                  add: '+',
                  replace: '↻',
                  conflict: '≠',
                  outgoing: '↑',
                  recover: '−',
                  restore: '⤴',
                  choose: '?',
                })[change.op] +
                ' ' +
                change.name,
            )
          : ['✓'],
      }
    }
    check(approval === snapshot, 'CONFLICT')
    if (!restoreMissing) plan.rows = plan.rows.filter((change) => change.op !== 'choose')
    return await applyChanges(peer, pin, shareConfig, plan, decisions)
  } finally {
    busyPeers.delete(peer)
  }
}
export function checkFolderProposal(peer, pin, proposal) {
  const share = requireActiveShare(peer, pin)
  check(share.mode === 'both' && proposal.kind === 'file', 'DENIED')
  peer.peer(pin, 'file')
  check(share.rev === proposal.share, 'CONFLICT')
  const parts = validateRelativePath(proposal.relative)
  check(parts.at(-1) === proposal.name && isIncluded(share, proposal.relative), 'DENIED')
  return share
}
export async function importFolderProposal(peer, id) {
  check(!busyPeers.has(peer), 'BUSY')
  busyPeers.add(peer)
  try {
    const job = peer.job(id, null, 'in')
    const info = JSON.parse(peer.setting('proposal:' + id) || 'null')
    check(job.status === 'done' && info && !info.applied, 'CONFLICT')
    const config = checkFolderProposal(peer, job.pin, { ...info, ...job })
    check(path.dirname(job.file) === peer.inbox, 'DENIED')
    statRegularFile(job.file)
    check((await hashFile(job.file)) === job.sha, 'INTEGRITY')
    assertShareUnchanged(peer, job.pin, config)
    const destination = resolveFile(config, info.relative, true)
    const dir = path.dirname(destination)
    const start = path.parse(destination)
    const candidates = fs
      .readdirSync(dir)
      .filter(
        (name) =>
          name === start.base ||
          (name.startsWith(start.name + ' (') && name.endsWith(')' + start.ext)),
      )
    for (const name of candidates) {
      const file = path.join(dir, name)
      statRegularFile(file)
      if ((await hashFile(file)) === job.sha) {
        assertShareUnchanged(peer, job.pin, config)
        peer.setting('proposal:' + id, JSON.stringify({ ...info, applied: true }))
        return { name }
      }
    }
    const temp = path.join(dir, '.bridge-' + randomUUID())
    fs.copyFileSync(job.file, temp, fs.constants.COPYFILE_EXCL)
    try {
      check((await hashFile(temp)) === job.sha, 'INTEGRITY')
      assertShareUnchanged(peer, job.pin, config)
      const output = availablePath(dir, start.base)
      fs.linkSync(temp, output)
      peer.setting('proposal:' + id, JSON.stringify({ ...info, applied: true }))
      return { name: path.basename(output) }
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(validateLocalPath(temp))
    }
  } finally {
    busyPeers.delete(peer)
  }
}
