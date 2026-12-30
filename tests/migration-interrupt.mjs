import { DatabaseSync } from 'node:sqlite'
import { TransferStore } from '../crates/core/store.mjs'

const [profileDir, stage] = process.argv.slice(2)
const original = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) {
  if (sql === 'COMMIT') {
    if (stage === 'power') process.exit(71)
    if (stage === 'space') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  }
  return original.call(this, sql)
}
try {
  new TransferStore(profileDir)
} catch (error) {
  if (error.code === 'ENOSPC') process.exit(72)
  throw error
}
