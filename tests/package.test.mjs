import test from 'node:test'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { workspace } from './support.mjs'
import { hashFile } from '../crates/core/guard.mjs'
test('Windows setup payload and loopback launch', async (context) => {
  let cleanup
  const parent = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
  context.after(() => cleanup())
  if (process.platform === 'win32') {
    const manifest = JSON.parse(fs.readFileSync('out/SHA256.json'))
    for (const row of manifest) assert.equal(await hashFile(path.join('out', row.file)), row.sha256)
    execFileSync(path.resolve('out/Bridge-Setup-x64-unsigned.exe'), ['--extract', parent], {
      windowsHide: true,
    })
  }
  const runtimeDir =
    process.platform === 'win32'
      ? path.join(parent, 'Bridge-1.1.1-alpha.1')
      : path.resolve('out/runtime')
  const { startDesktop } = await import(
    pathToFileURL(path.join(runtimeDir, 'apps/desktop/server.mjs'))
  )
  const app = await startDesktop({ dir: path.join(parent, 'runtime') })
  try {
    const html = await fetch(app.origin).then((response) => response.text())
    assert.match(html, /Bridge/)
    const login = (origin) =>
      fetch(app.origin + '/login', {
        method: 'POST',
        headers: { Origin: origin },
        body: JSON.stringify({ code: app.code }),
      })
    assert.equal((await login('https://example.org')).status, 403)
    assert.equal((await login(app.origin)).status, 200)
    assert.equal((await login(app.origin)).status, 403)
    assert.equal(
      (
        await fetch(app.origin + '/api', {
          method: 'POST',
          headers: { Origin: app.origin },
          body: '{}',
        })
      ).status,
      403,
    )
  } finally {
    app.close()
  }
})
