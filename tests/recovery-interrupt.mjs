import fs from 'node:fs'
import path from 'node:path'
import { TransferStore } from '../crates/core/store.mjs'
import { beginRecovery, finishRecovery } from '../crates/core/recovery.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { randomUUID } from 'node:crypto'

const [root, stop] = process.argv.slice(2)
const dir = path.join(root, 'data'),
  store = new TransferStore(path.join(root, 'profile'))
const target = path.join(dir, 'notes.txt'),
  tmp = path.join(dir, '.bridge-' + randomUUID())
fs.writeFileSync(tmp, 'new')
const rename = fs.renameSync
fs.renameSync = (source, destination) => {
  if (source === target && stop === 'beforeMove') process.exit(70)
  rename(source, destination)
  if (source === target && stop === 'afterRename') process.exit(70)
}
const record = beginRecovery(
  store,
  { dir },
  { name: 'notes.txt', sha: hashBytes('new'), old: hashBytes('old') },
  target,
  tmp,
)
if (stop === 'moved') process.exit(70)
fs.linkSync(tmp, target)
if (stop === 'linked') process.exit(70)
fs.unlinkSync(tmp)
if (stop === 'beforeCommit') process.exit(70)
finishRecovery(store, record)
if (stop === 'afterCommit') process.exit(70)
