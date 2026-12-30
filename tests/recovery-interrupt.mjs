import fs from 'node:fs'
import path from 'node:path'
import { TransferStore } from '../crates/core/store.mjs'
import { beginRecovery, finishRecovery } from '../crates/core/recovery.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { randomUUID } from 'node:crypto'

const [root, interruptAt] = process.argv.slice(2)
const dataDir = path.join(root, 'data'),
  store = new TransferStore(path.join(root, 'profile'))
const target = path.join(dataDir, 'notes.txt'),
  stagedFile = path.join(dataDir, '.bridge-' + randomUUID())
fs.writeFileSync(stagedFile, 'new')
const rename = fs.renameSync
fs.renameSync = (source, destination) => {
  if (source === target && interruptAt === 'beforeMove') process.exit(70)
  rename(source, destination)
  if (source === target && interruptAt === 'afterRename') process.exit(70)
}
const record = beginRecovery(
  store,
  { dir: dataDir },
  { name: 'notes.txt', sha: hashBytes('new'), old: hashBytes('old') },
  target,
  stagedFile,
)
if (interruptAt === 'moved') process.exit(70)
fs.linkSync(stagedFile, target)
if (interruptAt === 'linked') process.exit(70)
fs.unlinkSync(stagedFile)
if (interruptAt === 'beforeCommit') process.exit(70)
finishRecovery(store, record)
if (interruptAt === 'afterCommit') process.exit(70)
