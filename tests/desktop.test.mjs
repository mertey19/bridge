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
  async (context) => {
    let cleanup
    const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
    const senderDesktop = await startDesktop({ dir: path.join(root, 'pc'), name: 'Workstation' })
    const receiverDesktop = await startDesktop({
      dir: path.join(root, 'tablet'),
      name: 'Shared tablet in the student study room',
    })
    context.after(() => {
      senderDesktop.close()
      receiverDesktop.close()
      cleanup()
    })
    const browserPath =
      process.env.BRIDGE_BROWSER || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    const browser = await chromium.launch({
      executablePath: browserPath,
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
      async function openDesktopPage(app) {
        const page = await browser.newPage({
          viewport: { width: 1150, height: 780 },
          deviceScaleFactor: app === senderDesktop ? 1.5 : 1,
          reducedMotion: 'reduce',
        })
        page.setDefaultTimeout(9500)
        page.on('pageerror', (error) => errors.push(error.message))
        await page.route('**/*', (route) =>
          route
            .request()
            .url()
            .startsWith(app.origin + '/')
            ? route.continue()
            : route.abort(),
        )
        await page.goto(app.origin)
        await page.getByLabel('Local code').fill(app.code)
        await page.getByText('Continue').click()
        await page.getByText('Connect your first device').waitFor()
        assert.equal(await page.locator('html').getAttribute('lang'), 'en')
        return page
      }
      const senderPage = await openDesktopPage(senderDesktop),
        receiverPage = await openDesktopPage(receiverDesktop)
      await senderPage.screenshot({ path: 'docs/evidence/desktop.png' })
      await senderPage.getByRole('button', { name: /Scan code/ }).click()
      await senderPage
        .getByText('Scan the QR code or paste the invitation on the other device.')
        .waitFor()
      await senderPage.getByRole('button', { name: 'Collapse sidebar' }).click()
      await senderPage.locator('.layout.compact').waitFor()
      await senderPage.getByRole('button', { name: 'Expand sidebar' }).click()
      await senderPage.getByRole('button', { name: 'Settings', exact: true }).click()
      for (const accent of ['Violet', 'Rose', 'Teal', 'Blue']) {
        await senderPage.getByRole('button', { name: accent, exact: true }).click()
        await senderPage.locator('html[data-accent="' + accent + '"]').waitFor()
      }
      for (const theme of ['Dark', 'Light', 'System']) {
        await senderPage.getByRole('button', { name: theme, exact: true }).click()
        await senderPage.locator('html[data-theme="' + theme.toLowerCase() + '"]').waitFor()
      }
      await senderPage.getByRole('button', { name: 'Devices', exact: true }).click()
      await senderPage.getByText('Connect your first device').click()
      await senderPage.getByText('Create QR code').click()
      const invitation = await senderPage.getByLabel('Invitation').inputValue()
      await receiverPage.getByText('Connect your first device').click()
      await receiverPage
        .getByPlaceholder('Paste the invitation from the other device')
        .fill(invitation)
      await receiverPage.getByRole('button', { name: 'Connect', exact: true }).click()
      await senderPage.getByText('Approve', { exact: true }).click()
      await receiverPage.locator('input[type=file]').setInputFiles({
        name: 'Lecture notes.pdf',
        mimeType: 'application/pdf',
        buffer: pdf('Study'),
      })
      await senderPage.getByText('Accept').click()
      await receiverPage.getByText(/Delivered/).waitFor()
      assert.deepEqual(
        fs.readFileSync(path.join(senderDesktop.peer.inbox, 'Lecture notes.pdf')),
        pdf('Study'),
      )
      await receiverPage.screenshot({ path: 'docs/evidence/transfer.png' })
      await receiverPage.getByRole('button', { name: 'Transfers', exact: true }).click()
      const search = receiverPage.getByRole('searchbox')
      await search.fill('notes')
      await receiverPage.getByText('Lecture notes.pdf').waitFor()
      await receiverPage.getByLabel('Filter transfers').selectOption('in')
      await receiverPage.getByText('No matching transfers.').waitFor()
      await receiverPage.getByLabel('Filter transfers').selectOption('out')
      await receiverPage.getByText('Lecture notes.pdf').waitFor()
      await receiverPage.getByRole('button', { name: 'Devices', exact: true }).click()
      await receiverPage.emulateMedia({ colorScheme: 'dark' })
      await receiverPage.screenshot({ path: 'docs/evidence/dark.png' })
      await receiverPage.emulateMedia({ colorScheme: 'light' })
      await receiverPage.setViewportSize({ width: 375, height: 812 })
      await receiverPage.screenshot({ path: 'docs/evidence/narrow.png', fullPage: true })
      assert.ok(
        await receiverPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      const receiverPin = receiverDesktop.peer.keys.pin
      const senderPin = senderDesktop.peer.keys.pin
      senderDesktop.peer.permissions(receiverPin, ['file', 'link'])
      receiverDesktop.peer.permissions(senderPin, ['file', 'link', 'monitor'])
      await assert.rejects(receiverDesktop.peer.call(senderPin, 'monitor'), /DENIED/)
      await senderDesktop.peer.call(receiverPin, 'hello')
      assert.deepEqual(senderDesktop.peer.state().peers[0].remoteGrants, [
        'file',
        'link',
        'monitor',
      ])
      await senderPage.getByRole('button', { name: 'Permissions', exact: true }).click()
      await senderPage.getByText(/CPU .*RAM/).waitFor()
      await senderPage.getByRole('button', { name: 'Close', exact: true }).click()
      await receiverPage.getByRole('button', { name: 'Permissions', exact: true }).click()
      assert.equal(await receiverPage.getByText(/CPU .*RAM|Sampling/).count(), 0)
      await receiverPage.getByRole('button', { name: 'Close', exact: true }).click()
      senderDesktop.peer.autoAccept(receiverPin, true)
      const batch = [
        { name: 'Ölçü 📐.pdf', mimeType: 'application/pdf', buffer: pdf('Measurements') },
        {
          name: 'Notes.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('Aynı işlemde iki dosya'),
        },
      ]
      await receiverPage.locator('input[type=file]').setInputFiles(batch)
      await receiverPage
        .getByText(/Delivered/)
        .nth(2)
        .waitFor({ timeout: 25000 })
      for (const file of batch)
        assert.deepEqual(
          fs.readFileSync(path.join(senderDesktop.peer.inbox, file.name)),
          file.buffer,
        )
      assert.ok(
        await receiverPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      await senderPage.getByRole('button', { name: 'Notes.txt', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Preview file', exact: true }).click()
      await senderPage.locator('.file-preview pre').waitFor()
      assert.equal(
        await senderPage.locator('.file-preview pre').textContent(),
        batch[1].buffer.toString(),
      )
      const link = 'https://example.org/notes?q=42#ölçüm'
      await receiverPage.getByRole('button', { name: 'Send link', exact: true }).click()
      await receiverPage.locator('dialog textarea').fill(link)
      await receiverPage.getByRole('button', { name: 'Send', exact: true }).click()
      await senderPage.getByText('Accept').click()
      await senderPage.getByRole('button', { name: 'Review' }).click()
      await senderPage.getByText('example.org', { exact: true }).waitFor()
      assert.equal(await senderPage.locator('dialog code').textContent(), new URL(link).href)
      const source = senderDesktop.peer.peer(receiverPin)
      const makePhone = (port) =>
        senderDesktop.peer.run('UPDATE peers SET port=? WHERE pin=?', port, receiverPin)
      makePhone(null)
      receiverDesktop.peer.run('UPDATE peers SET port=NULL WHERE pin=?', senderPin)
      senderDesktop.peer.sessions.delete(receiverPin)
      await senderPage.getByText(/Source device offline/).waitFor()
      assert.ok(await senderPage.getByRole('button', { name: 'Open', exact: true }).isDisabled())
      assert.ok(await senderPage.getByRole('button', { name: 'Copy', exact: true }).isEnabled())
      const transfer = senderDesktop.peer.state().jobs.find((job) => job.kind === 'link')
      const response = await senderPage.evaluate(async (transferId) => {
        const result = await fetch('/api', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + sessionStorage.getItem('bridge') },
          body: JSON.stringify({ action: 'openLink', id: transferId }),
        })
        return result.json()
      }, transfer.id)
      assert.equal(response.error, 'OFFLINE')
      assert.equal(fs.readFileSync(senderDesktop.peer.job(transfer.id).file, 'utf8'), link)
      makePhone(source.port)
      receiverDesktop.peer.run(
        'UPDATE peers SET port=? WHERE pin=?',
        senderDesktop.peer.port,
        senderPin,
      )
      await senderDesktop.peer.call(receiverPin, 'hello')
      await senderPage.getByRole('button', { name: 'Decline', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Review' }).waitFor({ state: 'hidden' })
      assert.equal(senderDesktop.peer.state().jobs.find((job) => job.kind === 'link').available, 0)
      assert.equal(
        senderDesktop.peer.state().jobs.find((job) => job.kind === 'link').content,
        'declined',
      )
      senderDesktop.peer.permissions(receiverPin, ['file', 'link', 'clipboard'])
      receiverDesktop.peer.permissions(senderPin, ['file', 'link', 'clipboard', 'monitor'])
      await receiverPage.locator('button[aria-label="Send to clipboard"]:not([title])').click()
      const png = 'apps/desktop/src-tauri/icons/icon.png'
      await receiverPage.locator('dialog input[accept="image/png"]').setInputFiles(png)
      await senderPage.getByText('Accept').click()
      const paste = senderPage.getByRole('button', { name: 'Copy to clipboard', exact: true })
      await paste.waitFor()
      const received = senderDesktop.peer.state().jobs.find((job) => job.kind === 'clipboard')
      const receivedFile = senderDesktop.peer.job(received.id).file
      assert.deepEqual(fs.readFileSync(receivedFile), fs.readFileSync(png))
      fs.unlinkSync(receivedFile)
      await paste.waitFor({ state: 'hidden' })
      await senderPage.getByText('Expired', { exact: true }).waitFor()
      await senderPage.setViewportSize({ width: 812, height: 375 })
      await senderPage.getByRole('button', { name: 'Settings', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Türkçe', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Cihazlar', exact: true }).click()
      await senderPage.getByRole('button', { name: 'İzinler', exact: true }).focus()
      await senderPage.keyboard.press('Enter')
      await senderPage.getByRole('dialog').waitFor()
      await senderPage.getByRole('button', { name: 'Kapat', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Ayarlar', exact: true }).click()
      await senderPage.getByRole('button', { name: 'English', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Devices', exact: true }).click()
      assert.equal(await senderPage.evaluate(() => window.devicePixelRatio), 1.5)
      for (const [width, height] of [
        [812, 375],
        [320, 640],
        [960, 720],
      ]) {
        await senderPage.setViewportSize({ width, height })
        assert.ok(
          await senderPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'Overflow at ' + width,
        )
      }
      await senderPage.screenshot({ path: 'docs/evidence/scale.png', fullPage: true })
      context.diagnostic(
        'Turkish and English, keyboard, long names, reduced motion, 320/375/812/960 px, Chromium DPR 1.5.',
      )
      await senderPage.getByRole('button', { name: 'Permissions', exact: true }).click()
      await senderPage.getByText(/CPU .*RAM/).waitFor()
      receiverDesktop.peer.permissions(senderPin, ['file', 'link'])
      await senderPage.getByText(/Offline or monitoring permission required/).waitFor()
      assert.equal(await senderPage.getByText(/CPU .*RAM/).count(), 0)
      await senderPage.getByRole('button', { name: 'Close', exact: true }).click()
      await senderPage.getByRole('button', { name: 'Permissions', exact: true }).click()
      await senderPage.getByText('Forget device').click()
      await senderPage.getByText('Revoke access now').click()
      await senderPage.getByText('Connect your first device').waitFor()
      await assert.rejects(
        receiverDesktop.peer.call(senderDesktop.peer.keys.pin, 'hello'),
        /DENIED/,
      )
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
