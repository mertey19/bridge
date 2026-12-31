import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webviewLaunch } from './webview.mjs'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import { workspace, pdf } from './support.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { BridgePeer } from '../crates/transport/peer.mjs'

async function waitForResult(checkResult, timeoutMs = 18000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await checkResult()
    if (result) return result
    await sleep(160)
  }
  throw Error('No response from test WebView or endpoint')
}
test(
  'Windows Tauri release · WebView2, independent TLS peer, PDF, reverse text, folder preview and apply, remote, revoke, quit',
  { timeout: 100000 },
  async (context) => {
    fs.mkdirSync('docs/evidence', { recursive: true })
    let cleanup
    const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
    const profile = path.join(root, 'profile')
    const webview = path.join(root, 'webview')
    const peer = await new BridgePeer(path.join(root, 'peer'), 'Test laptop').open()
    const program = path.resolve(process.env.BRIDGE_EXE || 'target/release/bridge.exe')
    assert.ok(fs.existsSync(program))
    const webviewTest = await webviewLaunch(webview)
    const child = spawn(program, [], {
      cwd: path.dirname(program),
      windowsHide: true,
      env: {
        ...process.env,
        BRIDGE_PORT: '0',
        BRIDGE_DEVICE_NAME: 'Studio PC',
        BRIDGE_BIND: '127.0.0.1',
        BRIDGE_PROFILE_DIR: profile,
        ...webviewTest.environment,
      },
    })
    let browser
    const exit = once(child, 'exit')
    child.stderr.pipe(process.stderr)
    try {
      browser = await webviewTest.connect(child)
      const page = await waitForResult(() =>
        browser
          .contexts()
          .flatMap((browserContext) => browserContext.pages())
          .find(
            (candidatePage) =>
              candidatePage.url().includes('tauri.localhost') &&
              !candidatePage.url().includes('?mini'),
          ),
      )
      page.setDefaultTimeout(16000)
      const button = (name) => page.getByRole('button', { name, exact: true })
      const click = (name) => button(name).click()
      page.on('pageerror', (error) => context.diagnostic(error.message.slice(0, 120)))
      await click('Connect your first device')
      await click('Create QR code')
      const invite = JSON.parse(await page.getByLabel('Invitation').inputValue())
      const remote = peer.pair(invite)
      await click('Approve')
      const pin = await remote
      await click('Mini Bridge')
      const mini = await waitForResult(() =>
        browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((window) => window.url().includes('?mini')),
      )
      await mini.locator('.peer[aria-pressed=true]').waitFor({ timeout: 12000 })
      const pinWindow = mini.getByRole('button', { name: 'Keep on top' })
      await pinWindow.click()
      await mini.locator('.mini-toolbar [aria-pressed=true]').waitFor({ timeout: 5000 })
      await pinWindow.click()
      await mini.locator('.mini-toolbar [aria-pressed=false]').waitFor({ timeout: 5000 })
      const emitMiniEvent = async (event, payload) =>
        mini.evaluate(
          ({ event, payload }) =>
            window.__TAURI_INTERNALS__.invoke('plugin:event|emit_to', {
              target: { kind: 'AnyLabel', label: 'mini' },
              event,
              payload,
            }),
          { event, payload },
        )
      const cardBounds = await mini.locator('.peer').boundingBox()
      const location = { x: cardBounds.x + 20, y: cardBounds.y + 20 }
      await emitMiniEvent('bridge-drag', location)
      await mini.locator('.peer.over').waitFor({ timeout: 4000 })
      assert.equal(await page.locator('.peer.over,.drop.drag').count(), 0)
      await emitMiniEvent('bridge-drag', null)
      await emitMiniEvent('bridge-drop', { batch: 0, names: ['Mini only.txt'], ...location })
      await mini.getByText('Mini only.txt').waitFor({ timeout: 4000 })
      assert.equal(await page.getByText('Mini only.txt').count(), 0)
      await mini.getByRole('button', { name: 'Cancel', exact: true }).click()
      await mini.screenshot({ path: 'docs/evidence/mini.png' })
      await mini.getByRole('button', { name: 'Open Bridge' }).click()
      const file = path.join(root, 'Lab report.pdf')
      fs.writeFileSync(file, pdf('native bridge'))
      const transferId = await peer.queue(pin, file)
      assert.equal((await peer.send(transferId)).status, 'pending')
      await click('Accept')
      await waitForResult(async () => (await peer.send(transferId)).status === 'done')
      await page.getByText(/Delivered/).waitFor()
      assert.deepEqual(
        fs.readFileSync(path.join(profile, 'Inbox', path.basename(file))),
        fs.readFileSync(file),
      )
      peer.permissions(pin, ['file', 'clipboard'])
      await click('Permissions')
      // Wait for the persisted permission before sending from the other peer.
      await page.getByRole('checkbox', { name: 'Clipboard', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Clipboard', exact: true, checked: true }).waitFor()
      assert.ok((await peer.call(pin, 'hello')).permissions.includes('clipboard'))
      await click('Close')
      await click('Send to clipboard')
      const text = 'İğne, ölçüm, 3,9 kΩ, ±12 V\nİkinci satır'
      await page.locator('dialog textarea').fill(text)
      await click('Send')
      const incoming = await waitForResult(() =>
        peer
          .state()
          .jobs.find((transfer) => transfer.kind === 'clipboard' && transfer.status === 'pending'),
      )
      peer.control(incoming.id, 'accept')
      await waitForResult(() => peer.job(incoming.id).status === 'done')
      assert.equal(fs.readFileSync(peer.job(incoming.id).file, 'utf8'), text)
      await page
        .getByText(/Delivered/)
        .nth(1)
        .waitFor()
      await page.screenshot({ path: 'docs/evidence/tauri-transfer.png' })
      await click('Permissions')
      peer.permissions(pin, ['file', 'clipboard', 'folder'])
      await page.getByRole('checkbox', { name: 'Folders', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Folders', exact: true, checked: true }).waitFor()
      await click('Close')
      const sourceDir = path.join(root, 'Source')
      const destinationDir = path.join(root, 'Destination')
      fs.mkdirSync(sourceDir)
      fs.mkdirSync(destinationDir)
      fs.writeFileSync(path.join(sourceDir, 'Readings.txt'), text)
      await manageShare(peer, { pin, op: 'select', folder: sourceDir, mode: 'source' })
      await click('Sync')
      await page.getByLabel('Folder path').fill(destinationDir)
      await click('Save')
      await click('Preview')
      await page.getByText('+ Readings.txt', { exact: true }).waitFor()
      assert.deepEqual(fs.readdirSync(destinationDir), [])
      await page.screenshot({
        path: 'docs/evidence/tauri-sync.png',
        mask: [page.getByLabel('Folder path')],
        maskColor: '#e4ebf6',
      })
      await click('Apply')
      await page.getByText('✓ Readings.txt', { exact: true }).waitFor()
      assert.equal(fs.readFileSync(path.join(destinationDir, 'Readings.txt'), 'utf8'), text)
      await click('Preview')
      await page.getByText('No changes', { exact: true }).waitFor()
      fs.writeFileSync(path.join(sourceDir, 'Readings.txt'), 'Second version')
      await click('Preview')
      await page.getByText('↻ Readings.txt', { exact: true }).waitFor()
      await click('Apply')
      await page.getByText('✓ Readings.txt', { exact: true }).waitFor()
      assert.equal(
        fs.readFileSync(path.join(destinationDir, 'Readings.txt'), 'utf8'),
        'Second version',
      )
      peer.permissions(pin, ['file', 'clipboard', 'folder', 'presentation', 'media'])
      await click('Devices')
      await click('Remote')
      await click('Media')
      await click('Volume level')
      const audio = spawnSync(path.resolve('crates/platform/Volume.exe'), ['volume'], {
        windowsHide: true,
      })
      assert.ifError(audio.error)
      if (audio.status === 0) await page.getByText(/^Volume [0-9]+%/).waitFor()
      else {
        assert.equal(audio.status, 1)
        await page.locator('dialog').getByText('Currently unavailable.', { exact: true }).waitFor()
        context.diagnostic('No Windows audio endpoint. Verified the unavailable response.')
      }
      await click('Presentation')
      assert.equal(await button('Live preview').count(), 0)
      await click('Full screen')
      await click('Leave full screen')
      await page.screenshot({ path: 'docs/evidence/tauri-remote.png' })
      await click('Close')
      peer.permissions(pin, ['file', 'clipboard', 'folder'])
      await button('Remote').waitFor({ state: 'hidden' })
      await click('Permissions')
      await click('Forget device')
      await click('Revoke access now')
      await button('Connect your first device').waitFor()
      await assert.rejects(peer.call(pin, 'hello'), /DENIED/)
      await click('Sync')
      await page.getByText('Local recovery', { exact: true }).click()
      await button('Restore').waitFor()
      await page.screenshot({
        path: 'docs/evidence/tauri-recovery.png',
        fullPage: true,
        mask: [page.locator('.backup small')],
        maskColor: '#e4ebf6',
      })
      await click('Restore')
      await page.getByText('↶ Readings (1).txt', { exact: true }).waitFor()
      assert.equal(fs.readFileSync(path.join(destinationDir, 'Readings (1).txt'), 'utf8'), text)
      assert.equal(
        fs.readFileSync(path.join(destinationDir, 'Readings.txt'), 'utf8'),
        'Second version',
      )
      await assert.rejects(peer.call(pin, 'hello'), /DENIED/)
      await click('Settings')
      await click('Quit')
      await waitForResult(() => child.exitCode !== null)
      assert.equal(child.exitCode, 0)
      await assert.rejects(peer.call(pin, 'hello'), /OFFLINE/)
      context.diagnostic(
        'PDF bytes and Turkish text matched, preview left directory empty, sync verified and old content recovered after forgetting the peer, media response checked, remote hidden on revocation, peer revoked and listener closed.',
      )
    } finally {
      await browser?.close().catch(() => {})
      if (child.exitCode === null) {
        child.kill()
        await exit
      }
      peer.close()
      await sleep(1200)
      cleanup()
    }
  },
)
