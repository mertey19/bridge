import jsQR from 'jsqr'
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { webkit, chromium } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { workspace } from './support.mjs'
import { startDesktop } from '../apps/desktop/server.mjs'
import { chunkSize } from '../apps/web/phone-wire.mjs'
import { preferredAddress } from '../crates/transport/peer.mjs'

test(
  'Safari layout · desktop approval, media picker, binary return, text, remote grants and disconnect',
  { timeout: 105000 },
  async (t) => {
    let cleanup
    const root = workspace({ after: (fn) => (cleanup = fn) })
    const app = await startDesktop({ dir: path.join(root, 'profile'), name: 'Studio PC' })
    const host = preferredAddress()
    const logs = []
    let pcBrowser, mobileBrowser, phone, pc
    fs.mkdirSync('docs/evidence', { recursive: true })
    const evidence = (name) => 'docs/evidence/phone-' + name + '.png'
    try {
      assert.notEqual(host, '127.0.0.1', 'Use a trusted private network for the phone E2E test')
      pcBrowser = await chromium.launch({ channel: 'msedge', headless: true })
      mobileBrowser = await webkit.launch({ headless: true })
      phone = await mobileBrowser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        acceptDownloads: true,
      })
      pc = await pcBrowser.newPage({ viewport: { width: 1080, height: 760 } })
      for (const page of [pc, phone]) {
        page.setDefaultTimeout(12000)
        page.on('pageerror', (error) => logs.push(error.message))
        page.on('console', (event) => {
          if (event.type() === 'error')
            logs.push(event.text().slice(0, 300) + ' @' + event.location().lineNumber)
        })
      }
      const button = (screen, name) => screen.getByRole('button', { name, exact: true })
      const click = async (screen, name) => button(screen, name).click()
      await pc.goto(app.origin)
      await pc.getByLabel('Local code').fill(app.code)
      await click(pc, 'Continue')
      await click(pc, 'Connect iPhone')
      await pc.getByLabel('Local address').selectOption(host)
      await click(pc, 'Show QR code')
      await pc.locator('.phone-qr svg').waitFor()
      const address = await pc.locator('.phone-start span').innerText()
      const code = (await pc.locator('.phone-start code').textContent()).replaceAll(' ', '')
      assert.equal(code.length, 32)
      assert.equal(address, 'http://' + host + ':47363')
      await pc.screenshot({ path: evidence('invitation') })
      const picture = await pc.locator('.phone-qr svg').screenshot()
      const scan = await pc.evaluate(async (pixels) => {
        const bitmap = await createImageBitmap(
          new Blob([Uint8Array.from(atob(pixels), (letter) => letter.charCodeAt(0))], {
            type: 'image/png',
          }),
        )
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')
        context.drawImage(bitmap, 0, 0)
        return {
          width: canvas.width,
          height: canvas.height,
          rgba: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data),
        }
      }, picture.toString('base64'))
      const invite = jsQR(Uint8ClampedArray.from(scan.rgba), scan.width, scan.height)
      assert.ok(
        invite && invite.data === address + '/#' + code,
        'QR must have the displayed address and a fresh invitation',
      )
      const start = await phone.goto(invite.data)
      assert.match(start.headers()['content-security-policy'], /frame-ancestors 'none'/)

      await phone.locator('#digits').waitFor()
      assert.equal(phone.url(), address + '/')
      const confirmation = await phone.locator('#digits').innerText()
      await pc.locator('.phone-start output').waitFor()
      assert.equal(await pc.locator('.phone-start output').innerText(), confirmation)
      await click(pc, 'Approve')
      await phone.locator('#connected').waitFor()
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      for (const width of [320, 375, 390, 430]) {
        await phone.setViewportSize({ width, height: 812 })
        assert.ok(
          await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        )
      }
      const file = randomBytes(chunkSize + 2547)
      await phone
        .locator('#photos')
        .setInputFiles({ name: 'video.mp4', mimeType: 'video/mp4', buffer: file })
      await button(pc, 'Save').waitFor()
      assert.equal(fs.existsSync(path.join(app.peer.inbox, 'video.mp4')), false)
      await click(pc, 'Save')
      await pc.getByText('Saved · video.mp4', { exact: true }).waitFor()
      assert.deepEqual(fs.readFileSync(path.join(app.peer.inbox, 'video.mp4')), file)
      await phone.locator('#draft').fill('https://example.org/path')
      await click(phone, 'Send to PC')
      await pc.getByText('https://example.org/path', { exact: true }).waitFor()
      await pc.getByPlaceholder('Text or link').fill('Bir iki üç ✓')
      await click(pc, 'Send message')
      await phone.getByText('Bir iki üç ✓', { exact: true }).waitFor()
      await pc
        .locator('.phone-session input[type=file]')
        .setInputFiles({ name: 'return.pdf', mimeType: 'application/pdf', buffer: file })
      await click(phone, 'Get file')
      const [download] = await Promise.all([
        phone.waitForEvent('download'),
        phone.getByRole('link', { name: 'Save', exact: true }).click(),
      ])
      assert.equal(download.suggestedFilename(), 'return.pdf')
      assert.deepEqual(fs.readFileSync(await download.path()), file)
      await click(phone, 'Slides')
      await phone.getByText(/Enable PowerPoint/).waitFor()
      await pc.getByLabel('PowerPoint', { exact: true }).click()
      await pc.getByLabel('PowerPoint', { exact: true }).and(pc.locator('input:checked')).waitFor()
      await button(phone, 'Next →').waitFor()
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await click(phone, 'Media')
      await phone.getByText(/Enable Media/).waitFor()
      await pc.getByLabel('Media', { exact: true }).click()
      await pc.getByLabel('Media', { exact: true }).and(pc.locator('input:checked')).waitFor()
      await button(phone, 'Play / pause').waitFor()
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await pc.screenshot({ path: evidence('paired') })
      await pc.getByLabel('Files & text', { exact: true }).click()
      await pc
        .getByLabel('Files & text', { exact: true })
        .and(pc.locator('input:not(:checked)'))
        .waitFor()
      await click(phone, 'Share')
      await phone.getByText(/Enable Files/).waitFor()
      await click(phone, 'Disconnect')
      await button(pc, 'Show QR code').waitFor()
      await click(pc, 'Show QR code')
      await pc.locator('.phone-qr svg').waitFor()
      const next = await pc.locator('.phone-start code').textContent()
      assert.ok(next.replaceAll(' ', '') !== code)
      await phone.goto(address + '/')
      await phone.locator('#code').fill(next)
      await click(phone, 'Connect')
      await button(pc, 'Decline').waitFor()
      await click(pc, 'Decline')
      await button(pc, 'Show QR code').waitFor()
      assert.deepEqual(logs, [])
    } catch (error) {
      console.error(logs)
      for (const [page, name] of [
        [phone, 'mobile'],
        [pc, 'desktop'],
      ]) {
        if (page && !page.isClosed())
          await page.screenshot({ path: evidence(name + '-error') }).catch(() => {})
      }
      throw error
    } finally {
      app.close()
      await mobileBrowser?.close()
      await pcBrowser?.close()
      cleanup()
    }
  },
)
