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
  const savedConfig = peer.setting('syncConfig:' + pin)
  check(savedConfig, 'DENIED')
  const shareConfig = JSON.parse(savedConfig)
  check(!shareConfig.paused, 'BUSY')
  validateLocalPath(shareConfig.dir, true)
  const stat = fs.statSync(shareConfig.dir, { bigint: true })
  check(shareConfig.ino === String(stat.ino) && shareConfig.dev === String(stat.dev), 'DENIED')
  return shareConfig
}
function assertShareUnchanged(peer, pin, shareConfig) {
  const currentConfig = requireActiveShare(peer, pin)
  check(currentConfig.rev === shareConfig.rev, 'CONFLICT')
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
function resolveFile(shareConfig, name, createParents = false) {
  check(isIncluded(shareConfig, name), 'DENIED')
  const parts = validateRelativePath(name),
    base = parts.pop()
  let parentDir = validateLocalPath(shareConfig.dir, true)
  for (const part of parts) {
    const candidate = path.join(parentDir, part)
    if (createParents && !fs.existsSync(candidate)) {
      check(
        !fs
          .readdirSync(parentDir)
          .some((entryName) => filenameKey(entryName) === filenameKey(part)),
        'CONFLICT',
      )
      fs.mkdirSync(candidate)
    }
    parentDir = validateLocalPath(candidate, true)
  }
  return path.join(parentDir, base)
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
    scannedPaths = new Set()
  let entryCount = 0
  async function scanDirectory(directory, prefix) {
    assertShareUnchanged(peer, pin, shareConfig)
    for (const entry of fs.readdirSync(validateLocalPath(directory, true), {
      withFileTypes: true,
    })) {
      if (entry.name.startsWith('.bridge-')) continue
      const name = prefix + entry.name
      if (!isIncluded(shareConfig, name)) continue
      check(!entry.isSymbolicLink(), 'DENIED')
      const key = filenameKey(name)
      check(!scannedPaths.has(key), 'CONFLICT')
      scannedPaths.add(key)
      check(++entryCount <= 1024, 'TOO_LARGE')
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await scanDirectory(file, name + '/')
        continue
      }
      const beforeHash = statRegularFile(file)
      const hash = await hashFile(file)
      const afterHash = statRegularFile(file)
      check(
        beforeHash.mtimeMs === afterHash.mtimeMs && beforeHash.size === afterHash.size,
        'CONFLICT',
      )
      if (peer.setting(conflictKey(shareConfig, name)) === hash) continue
      files.push({ name, size: beforeHash.size, sha: hash })
      check(files.length <= 256, 'TOO_LARGE')
    }
  }
  await scanDirectory(shareConfig.dir, '')
  assertShareUnchanged(peer, pin, shareConfig)
  return files.sort((left, right) => left.name.localeCompare(right.name, 'en'))
}
export async function serveShare(peer, pin, route, request, response) {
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
  response.writeHead(200, { 'Content-Type': 'application/octet-stream' })
  response.end(buffer)
}
function saveCommonHash(peer, pin, name, hash) {
  peer.run('INSERT OR REPLACE INTO sync VALUES(?,?,?)', pin, name, hash)
  peer.setting('verified:' + pin + ':' + hashBytes(name), hash)
}
async function planChanges(peer, pin, shareConfig, allowRemove) {
  check(shareConfig.mode !== 'source', 'DENIED')
  const localFiles = await scanShare(peer, pin, shareConfig)
  const {
    files: remoteFiles,
    share,
    complete,
    count: remoteCount,
    digest,
  } = await peer.call(pin, 'manifest')
  if (complete !== undefined || remoteCount !== undefined || digest !== undefined)
    check(
      complete === true &&
        Array.isArray(remoteFiles) &&
        remoteCount === remoteFiles.length &&
        digest === hashBytes(JSON.stringify(remoteFiles)),
      'INTEGRITY',
    )
  assertShareUnchanged(peer, pin, shareConfig)
  check(
    typeof share === 'string' &&
      share.length === 36 &&
      Array.isArray(remoteFiles) &&
      remoteFiles.length <= 256,
  )
  const syncedHashes = new Map(
    peer
      .all('SELECT path,hash FROM sync WHERE pair=?', pin)
      .map((change) => [change.path, change.hash]),
  )
  const sameRemoteShare = peer.setting('source:' + pin) === share
  const rows = [],
    common = [],
    remotePaths = new Set()
  for (const remoteEntry of remoteFiles) {
    const name = remoteEntry.name
    if (!isIncluded(shareConfig, name)) continue
    check(
      isSha256(remoteEntry.sha) &&
        Number.isSafeInteger(remoteEntry.size) &&
        remoteEntry.size >= 0 &&
        remoteEntry.size <= protocol.maxFile,
    )
    const key = filenameKey(name)
    check(!remotePaths.has(key), 'CONFLICT')
    remotePaths.add(key)
    const localEntry = localFiles.find((file) => filenameKey(file.name) === key)
    const lastSyncedHash = sameRemoteShare ? syncedHashes.get(name) : null
    if (localEntry?.sha === remoteEntry.sha) {
      common.push([name, remoteEntry.sha])
      continue
    }
    if (!localEntry && lastSyncedHash) {
      rows.push({
        op: shareConfig.mode === 'receive' ? 'restore' : 'choose',
        name,
        sha: remoteEntry.sha,
        size: remoteEntry.size,
        old: null,
      })
      continue
    }
    if (lastSyncedHash === remoteEntry.sha && shareConfig.mode === 'receive') continue
    let protectedCopy
    if (localEntry) {
      const resolution = peer.setting('resolved:' + conflictKey(shareConfig, name))
      if (resolution) {
        const saved = JSON.parse(resolution)
        if (saved.sha === remoteEntry.sha && saved.copy && isIncluded(shareConfig, saved.copy)) {
          const file = resolveFile(shareConfig, saved.copy)
          if (fs.existsSync(file) && (await hashFile(file)) === saved.sha)
            protectedCopy = saved.copy
        }
      }
    }
    if (protectedCopy && shareConfig.mode === 'receive') continue
    const verified = peer.setting('verified:' + pin + ':' + hashBytes(name)) === lastSyncedHash
    const outgoing = shareConfig.mode === 'both' && lastSyncedHash === remoteEntry.sha && verified
    const operation = !localEntry
      ? 'add'
      : lastSyncedHash === localEntry.sha &&
          localEntry.name === name &&
          (shareConfig.mode === 'receive' || verified)
        ? 'replace'
        : outgoing
          ? 'outgoing'
          : 'conflict'
    rows.push({
      op: operation,
      name,
      sha: remoteEntry.sha,
      size: remoteEntry.size,
      old: localEntry?.sha || null,
      protectedCopy,
    })
  }
  if (sameRemoteShare && allowRemove === true) {
    for (const localEntry of localFiles) {
      if (
        !remotePaths.has(filenameKey(localEntry.name)) &&
        syncedHashes.get(localEntry.name) === localEntry.sha
      )
        rows.push({ op: 'recover', name: localEntry.name, old: localEntry.sha })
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
      JSON.stringify({
        local: localFiles,
        list: remoteFiles,
        shareConfig,
        permissions: peer.peer(pin).permissions,
      }),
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
    const destinationDir = path.dirname(destination)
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
    const stagedFile = path.join(destinationDir, '.bridge-' + randomUUID())
    const stat = fs.statfsSync(destinationDir)
    check(stat.bavail * stat.bsize >= change.size + 16777216, 'SPACE')
    const fileHandle = fs.openSync(stagedFile, 'wx', 0o600)
    let recoveryRecord
    try {
      try {
        for (let offset = 0; offset < change.size; offset += protocol.chunk) {
          const block = await peer.call(pin, 'block', { share, name: change.name, offset }, true)
          assertShareUnchanged(peer, pin, shareConfig)
          check(block.length === Math.min(protocol.chunk, change.size - offset), 'INTEGRITY')
          check(fs.writeSync(fileHandle, block) === block.length, 'SPACE')
        }
        fs.fsyncSync(fileHandle)
      } finally {
        fs.closeSync(fileHandle)
      }
      check((await hashFile(stagedFile)) === change.sha, 'INTEGRITY')
      assertShareUnchanged(peer, pin, shareConfig)
      if (change.op === 'replace') {
        statRegularFile(destination)
        check((await hashFile(destination)) === change.old, 'CONFLICT')
        assertShareUnchanged(peer, pin, shareConfig)
        recoveryRecord = beginRecovery(peer, shareConfig, change, destination, stagedFile)
      }
      const target = availablePath(destinationDir, path.basename(destination))
      check(change.op === 'conflict' || target === destination, 'CONFLICT')
      fs.linkSync(stagedFile, target)
      if (change.op === 'conflict') {
        const copy = path.relative(shareConfig.dir, target).split(path.sep).join('/')
        peer.setting(conflictKey(shareConfig, copy), change.sha)
        peer.setting(
          'resolved:' + conflictKey(shareConfig, change.name),
          JSON.stringify({ copy, old: change.old, sha: change.sha }),
        )
      } else saveCommonHash(peer, pin, change.name, change.sha)
      fs.unlinkSync(stagedFile)
      if (recoveryRecord) finishRecovery(peer, recoveryRecord)
      items.push((change.op === 'conflict' ? '≠ ' : '✓ ') + path.relative(shareConfig.dir, target))
    } catch (error) {
      if (recoveryRecord && !fs.existsSync(destination)) {
        const backup = path.join(destinationDir, recoveryRecord.backup)
        if (fs.existsSync(backup)) {
          fs.linkSync(backup, destination)
          fs.unlinkSync(backup)
        }
      }
      throw error
    } finally {
      if (fs.existsSync(stagedFile) && !fs.lstatSync(stagedFile).isSymbolicLink())
        fs.unlinkSync(stagedFile)
    }
  }
  return { items }
}
// Advertise a revision in hello so idle peers can skip scanning unchanged folders.
export function watchShare(peer, pin) {
  const previousWatch = peer.watches.get(pin)
  previousWatch?.watcher?.close()
  peer.watches.delete(pin)
  reviewedPlans.delete(peer)
  const shareConfig = shareState(peer, pin)
  if (!shareConfig || shareConfig.paused) return
  const watch = { rev: randomUUID(), checked: 0, count: null }
  peer.watches.set(pin, watch)
  const invalidateScan = () => {
    watch.rev = randomUUID()
    watch.checked = 0
    watch.count = null
  }
  try {
    requireActiveShare(peer, pin)
    watch.watcher = fs.watch(shareConfig.dir, { recursive: true, persistent: false }, (_, name) => {
      if (!name || !path.basename(name).startsWith('.bridge-')) invalidateScan()
    })
    watch.watcher.on('error', () => {
      watch.watcher?.close()
      watch.watcher = null
      invalidateScan()
    })
  } catch {
    watch.watcher = null
  }
}
export function changeToken(peer, pin) {
  const watch = peer.watches.get(pin)
  if (!watch) return
  const shareConfig = shareState(peer, pin)
  if (shareConfig && shareConfig.mode !== 'receive' && !shareConfig.paused) return watch.rev
}
export async function reconcileShare(peer, pin, remoteRevision) {
  const watch = peer.watches.get(pin)
  if (!watch || watch.busy || busyPeers.has(peer)) return
  if (typeof remoteRevision !== 'string' || remoteRevision.length !== 36) {
    watch.count = null
    watch.checked = 0
    return
  }
  if (watch.remote === remoteRevision && Date.now() - watch.checked < 120000) return
  watch.busy = true
  try {
    const shareConfig = requireActiveShare(peer, pin)
    if (shareConfig.mode === 'source') return
    // A filesystem event during a scan invalidates its snapshot. Retry once on the new revision.
    for (let attempt = 0; attempt < 2; attempt++) {
      const localRevision = watch.rev
      const plan = await planChanges(peer, pin, shareConfig, false)
      if (peer.watches.get(pin) !== watch || busyPeers.has(peer)) return
      if (localRevision !== watch.rev) continue
      watch.count = plan.rows.length
      watch.checked = Date.now()
      watch.remote = remoteRevision
      break
    }
  } catch {
    watch.count = null
    watch.checked = 0
  } finally {
    watch.busy = false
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
    op: operation,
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
  if (operation === 'reject') return { items: [] }
  if (operation === 'pause' || operation === 'resume') {
    check(previous, 'DENIED')
    previous.paused = operation === 'pause'
    peer.setting('syncConfig:' + pin, JSON.stringify(previous))
    watchShare(peer, pin)
    return { items: [previous.paused ? 'Ⅱ' : '▶'] }
  }
  check(!busyPeers.has(peer), 'BUSY')
  if (operation === 'select') {
    check(path.isAbsolute(folder) && path.parse(folder).root !== path.resolve(folder))
    const sharedDir = validateLocalPath(folder, true)
    for (const [baseDir, otherDir] of [
      [sharedDir, peer.dir],
      [peer.dir, sharedDir],
    ]) {
      const relativePath = path.relative(baseDir, otherDir)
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
    const stat = fs.statSync(sharedDir, { bigint: true })
    const nextConfig = {
      dir: sharedDir,
      mode,
      exclude: exclude.map((excludedName) => filenameKey(validateFileName(excludedName))),
      ino: String(stat.ino),
      dev: String(stat.dev),
      paused: false,
    }
    if (
      previous &&
      Object.keys(nextConfig).every(
        (field) => JSON.stringify(previous[field]) === JSON.stringify(nextConfig[field]),
      )
    )
      return { items: ['✓ ' + sharedDir] }
    peer.run('DELETE FROM sync WHERE pair=?', pin)
    peer.setting('syncConfig:' + pin, JSON.stringify({ ...nextConfig, rev: randomUUID() }))
    watchShare(peer, pin)
    return { items: ['✓ ' + sharedDir] }
  }
  const shareConfig = requireActiveShare(peer, pin)
  check(path.resolve(folder) === shareConfig.dir, 'DENIED')
  if (operation === 'undo') return restoreBackup(peer, { folder: shareConfig.dir })
  check(operation === 'preview' || operation === 'apply')
  busyPeers.add(peer)
  try {
    if (operation === 'apply') check(approval, 'CONFLICT')
    const plan = await planChanges(peer, pin, shareConfig, allowRemove)
    const snapshot = hashBytes(JSON.stringify(plan))
    if (operation === 'preview') {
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
export async function importFolderProposal(peer, transferId) {
  check(!busyPeers.has(peer), 'BUSY')
  busyPeers.add(peer)
  try {
    const job = peer.job(transferId, null, 'in')
    const proposal = JSON.parse(peer.setting('proposal:' + transferId) || 'null')
    check(job.status === 'done' && proposal && !proposal.applied, 'CONFLICT')
    const config = checkFolderProposal(peer, job.pin, { ...proposal, ...job })
    check(path.dirname(job.file) === peer.inbox, 'DENIED')
    statRegularFile(job.file)
    check((await hashFile(job.file)) === job.sha, 'INTEGRITY')
    assertShareUnchanged(peer, job.pin, config)
    const destination = resolveFile(config, proposal.relative, true)
    const destinationDir = path.dirname(destination)
    const destinationParts = path.parse(destination)
    const candidates = fs
      .readdirSync(destinationDir)
      .filter(
        (name) =>
          name === destinationParts.base ||
          (name.startsWith(destinationParts.name + ' (') &&
            name.endsWith(')' + destinationParts.ext)),
      )
    for (const name of candidates) {
      const file = path.join(destinationDir, name)
      statRegularFile(file)
      if ((await hashFile(file)) === job.sha) {
        assertShareUnchanged(peer, job.pin, config)
        peer.setting('proposal:' + transferId, JSON.stringify({ ...proposal, applied: true }))
        return { name }
      }
    }
    const stagedFile = path.join(destinationDir, '.bridge-' + randomUUID())
    fs.copyFileSync(job.file, stagedFile, fs.constants.COPYFILE_EXCL)
    try {
      check((await hashFile(stagedFile)) === job.sha, 'INTEGRITY')
      assertShareUnchanged(peer, job.pin, config)
      const output = availablePath(destinationDir, destinationParts.base)
      fs.linkSync(stagedFile, output)
      peer.setting('proposal:' + transferId, JSON.stringify({ ...proposal, applied: true }))
      return { name: path.basename(output) }
    } finally {
      if (fs.existsSync(stagedFile)) fs.unlinkSync(validateLocalPath(stagedFile))
    }
  } finally {
    busyPeers.delete(peer)
  }
}
