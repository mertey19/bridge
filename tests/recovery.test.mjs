import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { TransferStore } from '../crates/core/store.mjs'
import { recoveryList, restoreBackup } from '../crates/core/recovery.mjs'
import { workspace } from './support.mjs'

for (const stage of [
  'beforeMove',
  'afterRename',
  'moved',
  'linked',
  'beforeCommit',
  'afterCommit',
]) {
  test('B11-02 restart after ' + stage + ' preserves both files exactly once', (context) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const root = workspace(context),
        dataDir = path.join(root, 'data'),
        profile = path.join(root, 'profile')
      fs.mkdirSync(dataDir)
      fs.writeFileSync(path.join(dataDir, 'notes.txt'), 'old')
      const child = spawnSync(process.execPath, ['tests/recovery-interrupt.mjs', root, stage], {
        windowsHide: true,
      })
      assert.equal(child.status, 70, String(child.stderr))
      for (let restart = 0; restart < 2; restart++) {
        const store = new TransferStore(profile)
        try {
          const rows = recoveryList(store)
          assert.equal(rows.length, 1)
          assert.equal(rows[0].state, 'ready')
          assert.equal(fs.readFileSync(path.join(dataDir, 'notes.txt'), 'utf8'), 'new')
          if (restart) {
            restoreBackup(store, { id: rows[0].id })
            assert.equal(fs.readFileSync(path.join(dataDir, 'notes (1).txt'), 'utf8'), 'old')
            assert.throws(() => restoreBackup(store, { id: rows[0].id }))
            assert.equal(recoveryList(store).length, 0)
          }
        } finally {
          store.db.close()
        }
      }
    }
  })
}
test('upgrade interruption and ENOSPC roll back without widening any grant', (context) => {
  for (const stage of ['power', 'space']) {
    const root = workspace(context)
    const file = path.join(root, 'bridge.sqlite')
    const legacy = new DatabaseSync(file)
    legacy.exec(fs.readFileSync('crates/core/001.sql', 'utf8'))
    legacy
      .prepare('INSERT INTO peers VALUES(?,?,?,?,?)')
      .run('a'.repeat(64), 'old', null, null, '["file"]')
    legacy.close()
    const child = spawnSync(process.execPath, ['tests/migration-interrupt.mjs', root, stage], {
      windowsHide: true,
    })
    assert.equal(child.status, stage === 'power' ? 71 : 72, String(child.stderr))
    const check = new DatabaseSync(file)
    assert.equal(check.prepare("select * from settings where key='profile:1.1'").get(), undefined)
    check.close()
    for (let restart = 0; restart < 2; restart++) {
      const reopened = new TransferStore(root)
      assert.deepEqual(reopened.peer('a'.repeat(64)).permissions, ['file'])
      assert.equal(reopened.setting('profile:1.1'), '1')
      reopened.db.close()
    }
  }
})
