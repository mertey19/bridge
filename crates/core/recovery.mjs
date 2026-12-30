import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { validateLocalPath, validateFileName, check, availablePath, hashBytes } from './guard.mjs'

export function folderKey(folder) {
  const stat = fs.statSync(validateLocalPath(folder, true), { bigint: true })
  return hashBytes(String(stat.dev) + '/' + String(stat.ino))
}
function digest(file, links = 1) {
  const fd = fs.openSync(validateLocalPath(file), 'r')
  try {
    check(fs.fstatSync(fd).nlink === links, 'CONFLICT')
    const hash = createHash('sha256'),
      block = Buffer.alloc(262144)
    let n
    while ((n = fs.readSync(fd, block)) > 0) hash.update(block.subarray(0, n))
    return hash.digest('hex')
  } finally {
    fs.closeSync(fd)
  }
}
function paths(record, root = record.root) {
  check(folderKey(root) === record.folder, 'DENIED')
  const parts = record.name.split('/')
  for (const p of parts) check(validateFileName(p) === p, 'CONFLICT')
  const target = path.join(root, ...parts)
  const parent = validateLocalPath(path.dirname(target), true)
  check(/^\.bridge-undo-[\da-f-]{36}$/i.test(record.backup), 'INVALID')
  return { target, parent, backup: path.join(parent, record.backup) }
}
function save(store, row, state) {
  row.state = state
  store.setting('recovery:' + row.id, JSON.stringify(row))
}
function records(store) {
  return store
    .all("SELECT value FROM settings WHERE key LIKE 'recovery:%' ORDER BY rowid DESC")
    .map((r) => JSON.parse(r.value))
}
function migrateUndo(store) {
  for (const { key, value } of store.all(
    "SELECT * FROM settings WHERE key LIKE 'undo:%' AND value!=''",
  )) {
    const cfg = store.setting('syncConfig:' + key.slice(5))
    if (!cfg) continue
    const { dir: root, ino, dev } = JSON.parse(cfg)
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
        const resolved = paths(record)
        check(resolved.backup === legacy.backup, 'DENIED')
        record.sha = digest(resolved.backup)
        save(store, record, 'ready')
      } catch {
        save(store, { ...record, id: randomUUID() }, 'offline')
      }
    }
    store.setting(key, '')
  }
}
export function prepareUpgrade(store) {
  if (store.setting('profile:1.1')) return
  const snapshot = path.join(store.dir, 'before-1.1.sqlite')
  if (!fs.existsSync(snapshot)) {
    const tmp = snapshot + '.' + randomUUID()
    store.db.prepare('VACUUM INTO ?').run(tmp)
    fs.linkSync(tmp, snapshot)
    fs.unlinkSync(tmp)
  } else validateLocalPath(snapshot)
  store.db.exec('BEGIN IMMEDIATE')
  try {
    migrateUndo(store)
    store.setting('profile:1.1', '1')
    store.db.exec('COMMIT')
  } catch (error) {
    store.db.exec('ROLLBACK')
    throw error
  }
}
export function beginRecovery(store, config, change, original, temp) {
  const id = randomUUID()
  const row = {
    id,
    folder: folderKey(config.dir),
    root: config.dir,
    name: change.name,
    sha: change.old,
    next: change.sha,
    temp: temp && path.basename(temp),
    backup: '.bridge-undo-' + id,
    time: Date.now(),
  }
  const { backup, target } = paths(row)
  check(target === original && !fs.existsSync(backup), 'CONFLICT')
  check((fs.statSync(original).mode & 0o222) !== 0, 'DENIED')
  save(store, row, 'moving')
  fs.renameSync(original, backup)
  save(store, row, 'moved')
  return row
}
export function finishRecovery(store, row) {
  delete row.temp
  save(store, row, 'ready')
}
export function reconcileRecovery(store) {
  for (const row of records(store)) {
    if (!['moving', 'moved', 'publishing', 'restoring'].includes(row.state)) continue
    try {
      const { parent, target, backup } = paths(row)
      if (row.state === 'restoring') {
        check(validateFileName(row.output) === row.output, 'INVALID')
        const output = path.join(parent, row.output)
        if (!fs.existsSync(output)) save(store, row, 'ready')
        else if (digest(output) === row.sha) save(store, row, 'restored')
        else save(store, row, 'conflict')
        continue
      }
      if (!fs.existsSync(backup)) {
        check(row.state === 'moving' && digest(target) === row.sha, 'CONFLICT')
        if (!row.next) {
          save(store, row, 'aborted')
          continue
        }
        check(/^\.bridge-[\da-f-]{36}$/.test(row.temp), 'INVALID')
        check(digest(path.join(parent, row.temp)) === row.next, 'INTEGRITY')
        check(!fs.readdirSync(parent).includes(row.backup), 'CONFLICT')
        fs.renameSync(target, backup)
        save(store, row, 'moved')
      }
      check(digest(backup) === row.sha, 'INTEGRITY')
      if (row.next) {
        check(/^\.bridge-[\da-f-]{36}$/.test(row.temp), 'INVALID')
        const tmp = path.join(parent, row.temp)
        if (!fs.existsSync(target)) {
          check(digest(tmp) === row.next, 'INTEGRITY')
          fs.linkSync(tmp, target)
        }
        if (fs.existsSync(tmp)) {
          const a = fs.statSync(validateLocalPath(tmp), { bigint: true })
          const b = fs.statSync(validateLocalPath(target), { bigint: true })
          check(a.ino === b.ino && a.dev === b.dev && digest(tmp, 2) === row.next, 'CONFLICT')
          fs.unlinkSync(tmp)
        }
        check(digest(target) === row.next, 'INTEGRITY')
      } else check(!fs.existsSync(target), 'CONFLICT')
      finishRecovery(store, row)
    } catch (e) {
      row.reason = e.code || e.message
      save(store, row, 'conflict')
    }
  }
}
export function recoveryList(store) {
  return records(store)
    .filter((row) => !['restored', 'aborted'].includes(row.state))
    .map(({ id, root, name, time, state }) => ({ id, root, name, time, state }))
}
export function restoreBackup(store, { id, folder }) {
  const row = records(store).find((r) =>
    id ? r.id === id : r.root === folder && r.state === 'ready',
  )
  check(row && ['ready', 'offline', 'conflict'].includes(row.state), 'UNAVAILABLE')
  const root = folder || row.root
  const { parent, backup, target } = paths(row, root)
  check(row.sha && digest(backup) === row.sha, 'INTEGRITY')
  const out = availablePath(parent, path.basename(target))
  row.root = root
  row.output = path.basename(out)
  save(store, row, 'restoring')
  try {
    fs.copyFileSync(backup, out, fs.constants.COPYFILE_EXCL)
    check(digest(out) === row.sha, 'INTEGRITY')
    save(store, row, 'restored')
  } catch (e) {
    reconcileRecovery(store)
    throw e
  }
  return { items: ['↶ ' + path.relative(root, out)] }
}
export function inspectBackup(store, { folder, name, saveAs }) {
  const dir = validateLocalPath(folder, true)
  const names = fs
    .readdirSync(dir)
    .filter((n) => /^\.bridge-undo-[\da-f-]{36}$/i.test(n))
    .filter((n) => !records(store).some((r) => r.backup === n && r.sha))
  if (!name) return { items: names }
  check(names.includes(name), 'DENIED')
  const src = path.join(dir, name),
    sha = digest(src)
  if (!saveAs) return { name, sha, size: fs.statSync(src).size }
  const out = availablePath(dir, validateFileName(saveAs))
  fs.copyFileSync(src, out, fs.constants.COPYFILE_EXCL)
  check(digest(out) === sha, 'INTEGRITY')
  return { items: [path.basename(out)] }
}
