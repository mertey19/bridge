import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { startDesktop } from '../apps/desktop/server.mjs'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'

test(
  'Dropping on another device sends the file only to that peer',
  { timeout: 45000 },
  async (context) => {
    let cleanup
    const root = workspace({ after: (fn) => (cleanup = fn) })
    const desktop = await startDesktop({ dir: path.join(root, 'desktop'), name: 'Studio PC' })
    const peers = []
    let browser
    try {
      for (const name of ['Lab laptop', 'Pixel 8', 'Studio iPad']) {
        const peer = await new BridgePeer(path.join(root, name), name).open()
        peers.push(peer)
        desktop.peer.addPeer(peer.invite())
        peer.addPeer(desktop.peer.invite())
        peer.autoAccept(desktop.peer.keys.pin, true)
        await desktop.peer.call(peer.keys.pin, 'hello')
      }
      browser = await chromium.launch({
        executablePath:
          process.env.BRIDGE_BROWSER ||
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        headless: true,
      })
      const page = await browser.newPage({
        viewport: { width: 1150, height: 780 },
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(12000)
      await page.goto(desktop.origin)
      await page.getByLabel('Local code').fill(desktop.code)
      await page.getByText('Continue').click()
      const card = (name) => page.locator('.peer').filter({ hasText: name })
      await card('Lab laptop').click()
      const payload = await page.evaluateHandle(() => {
        const drag = new DataTransfer()
        drag.items.add(new File(['verified recipient'], 'Agenda.txt', { type: 'text/plain' }))
        return drag
      })
      await card('Studio iPad').dispatchEvent('drop', { dataTransfer: payload })
      await payload.dispose()
      await page.locator('.status.done').waitFor()
      assert.equal(await card('Studio iPad').getAttribute('aria-pressed'), 'true')
      assert.equal(
        fs.readFileSync(path.join(peers[2].inbox, 'Agenda.txt'), 'utf8'),
        'verified recipient',
      )
      for (const other of peers.slice(0, 2)) assert.equal(other.state().jobs.length, 0)
      fs.mkdirSync('docs/evidence', { recursive: true })
      await page.screenshot({ path: 'docs/evidence/recipients.png' })
      await page.setViewportSize({ width: 360, height: 780 })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    } finally {
      await browser?.close()
      desktop.close()
      for (const peer of peers) peer.close()
      cleanup()
    }
  },
)
