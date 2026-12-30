import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import { workspace, pdf } from './support.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { BridgePeer } from '../crates/transport/peer.mjs'

async function waitForResult(fn, ms = 18000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const result = await fn()
    if (result) return result
    await sleep(160)
  }
  throw Error('No response from test WebView or endpoint')
}
test(
  'Windows Tauri release · WebView2, independent TLS peer, PDF, reverse text, folder preview and apply, remote, revoke, quit',
  { timeout: 100000 },
  async (t) => {
    fs.mkdirSync('docs/evidence', { recursive: true })
    let cleanup
    const root = workspace({ after: (f) => (cleanup = f) })
    const profile = path.join(root, 'profile')
    const webview = path.join(root, 'webview')
    const peer = await new BridgePeer(path.join(root, 'peer'), 'Deneme cihazı').open()
    const program = path.resolve(process.env.BRIDGE_EXE || 'target/release/bridge.exe')
    assert.ok(fs.existsSync(program))
    const child = spawn(program, [], {
      cwd: path.dirname(program),
      windowsHide: true,
      env: {
        ...process.env,
        BRIDGE_PORT: '0',
        BRIDGE_DEVICE_NAME: 'Çalışma masası',
        BRIDGE_BIND: '127.0.0.1',
        BRIDGE_PROFILE_DIR: profile,
        WEBVIEW2_USER_DATA_FOLDER: webview,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --disable-background-networking --disable-sync --disable-component-update',
      },
    })
    let browser
    const exit = once(child, 'exit')
    child.stderr.pipe(process.stderr)
    try {
      const port = await waitForResult(() => {
        if (child.exitCode !== null) throw Error('Windows exit code ' + child.exitCode)
        for (const sub of ['', 'EBWebView']) {
          const file = path.join(webview, sub, 'DevToolsActivePort')
          if (fs.existsSync(file)) return Number(fs.readFileSync(file, 'utf8').split('\n')[0])
        }
      })
      browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
      const page = await waitForResult(() =>
        browser
          .contexts()
          .flatMap((c) => c.pages())
          .find((p) => p.url().includes('tauri.localhost')),
      )
      page.setDefaultTimeout(16000)
      const button = (name) => page.getByRole('button', { name, exact: true })
      const click = (name) => button(name).click()
      page.on('pageerror', (e) => t.diagnostic(e.message.slice(0, 120)))
      await click('İlk cihazını bağla')
      await click('QR kodu oluştur')
      const invite = JSON.parse(await page.getByLabel('Davet').inputValue())
      const remote = peer.pair(invite)
      await click('Onayla')
      const pin = await remote
      const file = path.join(root, 'Ölçüm raporu.pdf')
      fs.writeFileSync(file, pdf('native bridge'))
      const id = await peer.queue(pin, file)
      assert.equal((await peer.send(id)).status, 'pending')
      await click('Kabul et')
      await waitForResult(async () => (await peer.send(id)).status === 'done')
      await page.getByText(/Teslim edildi/).waitFor()
      assert.deepEqual(
        fs.readFileSync(path.join(profile, 'Inbox', path.basename(file))),
        fs.readFileSync(file),
      )
      peer.permissions(pin, ['file', 'clipboard'])
      await click('İzinler')
      // Wait for the persisted permission before sending from the other peer.
      await page.getByRole('checkbox', { name: 'Pano', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Pano', exact: true, checked: true }).waitFor()
      assert.ok((await peer.call(pin, 'hello')).permissions.includes('clipboard'))
      await click('Kapat')
      await click('Panoya gönder')
      const text = 'İğne, ölçüm, 3,9 kΩ, ±12 V\nİkinci satır'
      await page.locator('dialog textarea').fill(text)
      await click('Gönder')
      const incoming = await waitForResult(() =>
        peer.state().jobs.find((j) => j.kind === 'clipboard' && j.status === 'pending'),
      )
      peer.control(incoming.id, 'accept')
      await waitForResult(() => peer.job(incoming.id).status === 'done')
      assert.equal(fs.readFileSync(peer.job(incoming.id).file, 'utf8'), text)
      await page
        .getByText(/Teslim edildi/)
        .nth(1)
        .waitFor()
      await page.screenshot({ path: 'docs/evidence/tauri-transfer.png' })
      await click('İzinler')
      peer.permissions(pin, ['file', 'clipboard', 'folder'])
      await page.getByRole('checkbox', { name: 'Klasör', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Klasör', exact: true, checked: true }).waitFor()
      await click('Kapat')
      const from = path.join(root, 'Kaynak')
      const to = path.join(root, 'Kopya')
      fs.mkdirSync(from)
      fs.mkdirSync(to)
      fs.writeFileSync(path.join(from, 'Ölçüm.txt'), text)
      await manageShare(peer, { pin, op: 'select', folder: from, mode: 'source' })
      await click('Eşitleme')
      await page.getByLabel('Klasör yolu').fill(to)
      await click('Kaydet')
      await click('Önizle')
      await page.getByText('+ Ölçüm.txt', { exact: true }).waitFor()
      assert.deepEqual(fs.readdirSync(to), [])
      await page.screenshot({
        path: 'docs/evidence/tauri-sync.png',
        mask: [page.getByLabel('Klasör yolu')],
        maskColor: '#e4ebf6',
      })
      await click('Uygula')
      await page.getByText('✓ Ölçüm.txt', { exact: true }).waitFor()
      assert.equal(fs.readFileSync(path.join(to, 'Ölçüm.txt'), 'utf8'), text)
      await click('Önizle')
      await page.getByText('Değişiklik yok', { exact: true }).waitFor()
      peer.permissions(pin, ['file', 'clipboard', 'folder', 'presentation', 'media'])
      await click('Cihazlar')
      await click('Kumanda')
      await click('Medya')
      await click('Ses düzeyi')
      await page.getByText(/^Ses [0-9]+%/).waitFor()
      await click('Sunum')
      await page.screenshot({ path: 'docs/evidence/tauri-remote.png' })
      await click('Kapat')
      peer.permissions(pin, ['file', 'clipboard', 'folder'])
      await button('Kumanda').waitFor({ state: 'hidden' })
      await click('İzinler')
      await click('Cihazı unut')
      await click('Erişimi şimdi kaldır')
      await button('İlk cihazını bağla').waitFor()
      await assert.rejects(peer.call(pin, 'hello'), /DENIED/)
      await click('Ayarlar')
      await click('Tam çıkış')
      await waitForResult(() => child.exitCode !== null)
      assert.equal(child.exitCode, 0)
      await assert.rejects(peer.call(pin, 'hello'), /OFFLINE/)
      t.diagnostic(
        'PDF bytes and Turkish text matched, preview left directory empty, sync applied once, media volume read, remote hidden on revocation, peer revoked and listener closed.',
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
