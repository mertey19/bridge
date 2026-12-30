import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import { workspace, pdf } from './support.mjs'
import { startDesktop } from '../apps/desktop/server.mjs'
test(
  'React desktop · pairing, PDF batch, search, link rejection, stale monitor, revocation',
  { timeout: 100000 },
  async (t) => {
    let cleanup
    const root = workspace({ after: (f) => (cleanup = f) })
    const senderDesktop = await startDesktop({ dir: path.join(root, 'pc'), name: 'Bilgisayar' })
    const receiverDesktop = await startDesktop({ dir: path.join(root, 'tablet'), name: 'Öğrenci çalışma odasındaki paylaşılan tablet' })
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
        const p = await browser.newPage({
          viewport: { width: 1150, height: 780 },
          deviceScaleFactor: app === senderDesktop ? 1.5 : 1,
          reducedMotion: 'reduce',
        })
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
      await receiverPage.getByRole('button', { name: 'Aktarımlar', exact: true }).click()
      const search = receiverPage.getByRole('searchbox')
      await search.fill('notları')
      await receiverPage.getByText('Ders notları.pdf').waitFor()
      await receiverPage.getByLabel('Aktarım filtresi').selectOption('in')
      await receiverPage.getByText('Eşleşen aktarım yok.').waitFor()
      await receiverPage.getByLabel('Aktarım filtresi').selectOption('out')
      await receiverPage.getByText('Ders notları.pdf').waitFor()
      await receiverPage.getByRole('button', { name: 'Cihazlar', exact: true }).click()
      await receiverPage.emulateMedia({ colorScheme: 'dark' })
      await receiverPage.screenshot({ path: 'docs/evidence/dark.png' })
      await receiverPage.emulateMedia({ colorScheme: 'light' })
      await receiverPage.setViewportSize({ width: 375, height: 812 })
      await receiverPage.screenshot({ path: 'docs/evidence/narrow.png', fullPage: true })
      assert.ok(await receiverPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const receiverPin = receiverDesktop.peer.keys.pin
      const senderPin = senderDesktop.peer.keys.pin
      senderDesktop.peer.permissions(receiverPin, ['file', 'link', 'monitor'])
      receiverDesktop.peer.permissions(senderPin, ['file', 'link', 'monitor'])
      senderDesktop.peer.autoAccept(receiverPin, true)
      const batch = [
        { name: 'Ölçü 📐.pdf', mimeType: 'application/pdf', buffer: pdf('Measurements') },
        { name: 'Notlar.txt', mimeType: 'text/plain', buffer: Buffer.from('Aynı işlemde iki dosya') },
      ]
      await receiverPage.locator('input[type=file]').setInputFiles(batch)
      await receiverPage
        .getByText(/Teslim edildi/)
        .nth(2)
        .waitFor({ timeout: 25000 })
      for (const file of batch)
        assert.deepEqual(fs.readFileSync(path.join(senderDesktop.peer.inbox, file.name)), file.buffer)
      assert.ok(await receiverPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const link = 'https://example.org/notes?q=42#ölçüm'
      await receiverPage.getByRole('button', { name: 'Bağlantı gönder', exact: true }).click()
      await receiverPage.locator('dialog textarea').fill(link)
      await receiverPage.getByRole('button', { name: 'Gönder', exact: true }).click()
      await senderPage.getByText('Kabul et').click()
      await senderPage.getByRole('button', { name: 'İncele' }).click()
      await senderPage.getByText('example.org', { exact: true }).waitFor()
      assert.equal(await senderPage.locator('dialog code').textContent(), new URL(link).href)
      await senderPage.getByRole('button', { name: 'Reddet', exact: true }).click()
      await senderPage.getByRole('button', { name: 'İncele' }).waitFor({ state: 'hidden' })
      assert.equal(senderDesktop.peer.state().jobs.find((job) => job.kind === 'link').available, 0)
      await senderPage.setViewportSize({ width: 812, height: 375 })
      await senderPage.getByRole('button', { name: 'Ayarlar', exact: true }).click()
      await senderPage.getByRole('button', { name: 'English', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Devices', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Permissions', exact: true }).focus()
      await senderPage.keyboard.press('Enter')
      await senderPage.getByRole('dialog').waitFor()
      await senderPage.getByRole('button', { name: 'Close', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Settings', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Türkçe', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Cihazlar', exact: true }).click()
      assert.equal(await senderPage.evaluate(() => window.devicePixelRatio), 1.5)
      for (const [width, height] of [[812, 375], [320, 640], [960, 720]]) {
        await senderPage.setViewportSize({ width, height })
        assert.ok(
          await senderPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow at ' + width,
        )
      }
      await senderPage.screenshot({ path: 'docs/evidence/scale.png', fullPage: true })
      t.diagnostic('Turkish and English, keyboard, long names, reduced motion, 320/375/812/960 px, Chromium DPR 1.5.')
      await senderPage.getByText('İzinler').click()
      await senderPage.getByText(/CPU .*RAM/).waitFor()
      receiverDesktop.peer.permissions(senderPin, ['file', 'link'])
      await senderPage.getByText(/Çevrimdışı veya izleme izni gerekli/).waitFor()
      assert.equal(await senderPage.getByText(/CPU .*RAM/).count(), 0)
      await senderPage.getByRole('button', { name: 'Kapat', exact: true }).click()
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
