import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { validateLocalPath, validateFileName, check, availablePath, hashBytes } from './guard.mjs'

export function folderKey(folder) {
  const stat = fs.statSync(validateLocalPath(folder, true), { bigint: true })
  return hashBytes(String(stat.dev) + '/' + String(stat.ino))
}
function hashRecoveryFile(file, expectedLinks = 1) {
  const fileHandle = fs.openSync(validateLocalPath(file), 'r')
  try {
    check(fs.fstatSync(fileHandle).nlink === expectedLinks, 'CONFLICT')
    const hash = createHash('sha256'),
      block = Buffer.alloc(262144)
    let bytesRead
    while ((bytesRead = fs.readSync(fileHandle, block)) > 0)
      hash.update(block.subarray(0, bytesRead))
    return hash.digest('hex')
  } finally {
    fs.closeSync(fileHandle)
  }
}
function resolveRecoveryPaths(record, root = record.root) {
  check(folderKey(root) === record.folder, 'DENIED')
  const parts = record.name.split('/')
  for (const segment of parts) check(validateFileName(segment) === segment, 'CONFLICT')
  const target = path.join(root, ...parts)
  const parent = validateLocalPath(path.dirname(target), true)
  check(/^\.bridge-undo-[\da-f-]{36}$/i.test(record.backup), 'INVALID')
  return { target, parent, backup: path.join(parent, record.backup) }
}
function saveRecoveryState(store, row, state) {
  row.state = state
  store.setting('recovery:' + row.id, JSON.stringify(row))
}
function loadRecoveryRecords(store) {
  return store
    .all("SELECT value FROM settings WHERE key LIKE 'recovery:%' ORDER BY rowid DESC")
    .map((setting) => JSON.parse(setting.value))
}
function migrateUndoRecords(store) {
  for (const { key, value } of store.all(
    "SELECT * FROM settings WHERE key LIKE 'undo:%' AND value!=''",
  )) {
    const savedConfig = store.setting('syncConfig:' + key.slice(5))
    if (!savedConfig) continue
    const { dir: root, ino, dev } = JSON.parse(savedConfig)
    for (const legacy of JSON.parse(value)) {
      const backup = path.basename(legacy.backup)
      const record = {
        root,
        folder: hashBytes(dev + '/' + ino),
        name: legacy.name,
        backup,
        id: backup.slice(13),
        time: Date.now(),
      }
      try {
        const resolved = resolveRecoveryPaths(record)
        check(resolved.backup === legacy.backup, 'DENIED')
        record.sha = hashRecoveryFile(resolved.backup)
        saveRecoveryState(store, record, 'ready')
      } catch {
        saveRecoveryState(store, { ...record, id: randomUUID() }, 'offline')
      }
    }
    store.setting(key, '')
  }
}
export function prepareUpgrade(store) {
  if (store.setting('profile:1.1')) return
  const snapshot = path.join(store.dir, 'before-1.1.sqlite')
  if (!fs.existsSync(snapshot)) {
    const temporarySnapshot = snapshot + '.' + randomUUID()
    store.db.prepare('VACUUM INTO ?').run(temporarySnapshot)
    fs.linkSync(temporarySnapshot, snapshot)
    fs.unlinkSync(temporarySnapshot)
  } else validateLocalPath(snapshot)
  store.db.exec('BEGIN IMMEDIATE')
  try {
    migrateUndoRecords(store)
    store.setting('profile:1.1', '1')
    store.db.exec('COMMIT')
  } catch (error) {
    store.db.exec('ROLLBACK')
    throw error
  }
}
export function beginRecovery(store, config, change, original, stagedFile) {
  const id = randomUUID()
  const row = {
    id,
    folder: folderKey(config.dir),
    root: config.dir,
    name: change.name,
    sha: change.old,
    next: change.sha,
    temp: stagedFile && path.basename(stagedFile),
    backup: '.bridge-undo-' + id,
    time: Date.now(),
  }
  const { backup, target } = resolveRecoveryPaths(row)
  check(target === original && !fs.existsSync(backup), 'CONFLICT')
  check((fs.statSync(original).mode & 0o222) !== 0, 'DENIED')
  saveRecoveryState(store, row, 'moving')
  fs.renameSync(original, backup)
  saveRecoveryState(store, row, 'moved')
  return row
}
export function finishRecovery(store, row) {
  delete row.temp
  saveRecoveryState(store, row, 'ready')
}
export function reconcileRecovery(store) {
  for (const row of loadRecoveryRecords(store)) {
    if (!['moving', 'moved', 'publishing', 'restoring'].includes(row.state)) continue
    try {
      const { parent, target, backup } = resolveRecoveryPaths(row)
      if (row.state === 'restoring') {
        check(validateFileName(row.output) === row.output, 'INVALID')
        const output = path.join(parent, row.output)
        if (!fs.existsSync(output)) saveRecoveryState(store, row, 'ready')
        else if (hashRecoveryFile(output) === row.sha) saveRecoveryState(store, row, 'restored')
        else saveRecoveryState(store, row, 'conflict')
        continue
      }
      if (!fs.existsSync(backup)) {
        check(row.state === 'moving' && hashRecoveryFile(target) === row.sha, 'CONFLICT')
        if (!row.next) {
          saveRecoveryState(store, row, 'aborted')
          continue
        }
        check(/^\.bridge-[\da-f-]{36}$/.test(row.temp), 'INVALID')
        check(hashRecoveryFile(path.join(parent, row.temp)) === row.next, 'INTEGRITY')
        check(!fs.readdirSync(parent).includes(row.backup), 'CONFLICT')
        fs.renameSync(target, backup)
        saveRecoveryState(store, row, 'moved')
      }
      check(hashRecoveryFile(backup) === row.sha, 'INTEGRITY')
      if (row.next) {
        check(/^\.bridge-[\da-f-]{36}$/.test(row.temp), 'INVALID')
        const stagedFile = path.join(parent, row.temp)
        if (!fs.existsSync(target)) {
          check(hashRecoveryFile(stagedFile) === row.next, 'INTEGRITY')
          fs.linkSync(stagedFile, target)
        }
        if (fs.existsSync(stagedFile)) {
          const stagedStats = fs.statSync(validateLocalPath(stagedFile), { bigint: true })
          const targetStats = fs.statSync(validateLocalPath(target), { bigint: true })
          check(
            stagedStats.ino === targetStats.ino &&
              stagedStats.dev === targetStats.dev &&
              hashRecoveryFile(stagedFile, 2) === row.next,
            'CONFLICT',
          )
          fs.unlinkSync(stagedFile)
        }
        check(hashRecoveryFile(target) === row.next, 'INTEGRITY')
      } else check(!fs.existsSync(target), 'CONFLICT')
      finishRecovery(store, row)
    } catch (error) {
      row.reason = error.code || error.message
      saveRecoveryState(store, row, 'conflict')
    }
  }
}
export function recoveryList(store) {
  return loadRecoveryRecords(store)
    .filter((row) => !['restored', 'aborted'].includes(row.state))
    .map(({ id, root, name, time, state }) => ({ id, root, name, time, state }))
}
export function restoreBackup(store, { id, folder }) {
  const row = loadRecoveryRecords(store).find((record) =>
    id ? record.id === id : record.root === folder && record.state === 'ready',
  )
  check(row && ['ready', 'offline', 'conflict'].includes(row.state), 'UNAVAILABLE')
  const root = folder || row.root
  const { parent, backup, target } = resolveRecoveryPaths(row, root)
  check(row.sha && hashRecoveryFile(backup) === row.sha, 'INTEGRITY')
  const restoredPath = availablePath(parent, path.basename(target))
  row.root = root
  row.output = path.basename(restoredPath)
  saveRecoveryState(store, row, 'restoring')
  try {
    fs.copyFileSync(backup, restoredPath, fs.constants.COPYFILE_EXCL)
    check(hashRecoveryFile(restoredPath) === row.sha, 'INTEGRITY')
    saveRecoveryState(store, row, 'restored')
  } catch (error) {
    reconcileRecovery(store)
    throw error
  }
  return { items: ['↶ ' + path.relative(root, restoredPath)] }
}
export function inspectBackup(store, { folder, name, saveAs }) {
  const directory = validateLocalPath(folder, true)
  const names = fs
    .readdirSync(directory)
    .filter((fileName) => /^\.bridge-undo-[\da-f-]{36}$/i.test(fileName))
    .filter(
      (fileName) =>
        !loadRecoveryRecords(store).some((record) => record.backup === fileName && record.sha),
    )
  if (!name) return { items: names }
  check(names.includes(name), 'DENIED')
  const backupPath = path.join(directory, name),
    sha = hashRecoveryFile(backupPath)
  if (!saveAs) return { name, sha, size: fs.statSync(backupPath).size }
  const copyPath = availablePath(directory, validateFileName(saveAs))
  fs.copyFileSync(backupPath, copyPath, fs.constants.COPYFILE_EXCL)
  check(hashRecoveryFile(copyPath) === sha, 'INTEGRITY')
  return { items: [path.basename(copyPath)] }
}
