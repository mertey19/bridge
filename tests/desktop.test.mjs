import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import { workspace, pdf } from './support.mjs'
import { startDesktop } from '../apps/desktop/server.mjs'
test(
  'React desktop · 2 browser contexts · approve, transfer, revoke',
  { timeout: 100000 },
  async (t) => {
    let cleanup
    const root = workspace({ after: (f) => (cleanup = f) })
    const senderDesktop = await startDesktop({ dir: path.join(root, 'pc'), name: 'Bilgisayar' })
    const receiverDesktop = await startDesktop({ dir: path.join(root, 'tablet'), name: 'Tablet' })
    t.after(() => {
      senderDesktop.close()
      receiverDesktop.close()
      cleanup()
    })
    const exe =
      process.env.BRIDGE_BROWSER || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    const browser = await chromium.launch({
      executablePath: exe,
      headless: true,
      args: [
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--no-first-run',
        '--disk-cache-size=1000000',
      ],
    })
    try {
      fs.mkdirSync('docs/evidence', { recursive: true })
      const errors = []
      async function page(app) {
        const p = await browser.newPage({ viewport: { width: 1150, height: 780 } })
        p.setDefaultTimeout(9500)
        p.on('pageerror', (e) => errors.push(e.message))
        await p.route('**/*', (route) =>
          route
            .request()
            .url()
            .startsWith(app.origin + '/')
            ? route.continue()
            : route.abort(),
        )
        await p.goto(app.origin)
        await p.getByLabel('Yerel kod').fill(app.code)
        await p.getByText('Devam et').click()
        await p.getByText('İlk cihazını bağla').waitFor()
        return p
      }
      const senderPage = await page(senderDesktop),
        receiverPage = await page(receiverDesktop)
      await senderPage.screenshot({ path: 'docs/evidence/desktop.png' })
      await senderPage.getByText('İlk cihazını bağla').click()
      await senderPage.getByText('QR kodu oluştur').click()
      const invitation = await senderPage.getByLabel('Davet').inputValue()
      await receiverPage.getByText('İlk cihazını bağla').click()
      await receiverPage.getByPlaceholder('Diğer cihazdaki daveti yapıştır').fill(invitation)
      await receiverPage.getByRole('button', { name: 'Bağlan', exact: true }).click()
      await senderPage.getByText('Onayla', { exact: true }).click()
      await receiverPage
        .locator('input[type=file]')
        .setInputFiles({ name: 'Ders notları.pdf', mimeType: 'application/pdf', buffer: pdf('Study') })
      await senderPage.getByText('Kabul et').click()
      await receiverPage.getByText(/Teslim edildi/).waitFor()
      assert.deepEqual(
        fs.readFileSync(path.join(senderDesktop.peer.inbox, 'Ders notları.pdf')),
        pdf('Study'),
      )
      await receiverPage.screenshot({ path: 'docs/evidence/transfer.png' })
      await receiverPage.setViewportSize({ width: 375, height: 812 })
      await receiverPage.screenshot({ path: 'docs/evidence/narrow.png', fullPage: true })
      assert.ok(await receiverPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await senderPage.getByText('İzinler').click()
      await senderPage.getByText('Cihazı unut').click()
      await senderPage.getByText('Erişimi şimdi kaldır').click()
      await senderPage.getByText('İlk cihazını bağla').waitFor()
      await assert.rejects(receiverDesktop.peer.call(senderDesktop.peer.keys.pin, 'hello'), /DENIED/)
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
