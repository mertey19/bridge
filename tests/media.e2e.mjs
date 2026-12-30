import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright-core'
import { setTimeout as delay } from 'node:timers/promises'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { workspace } from './support.mjs'
import path from 'node:path'

// Silent PCM gives Chromium a real playback timeline without changing the user's volume.
function silentAudio() {
  const bytes = 8000 * 2 * 90
  const wav = Buffer.alloc(bytes + 44)
  wav.write('RIFF')
  wav.writeUInt32LE(bytes + 36, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(bytes, 40)
  return wav
}

test(
  'Windows media session over TLS · pause, replay rejection and resume',
  { timeout: 80000 },
  async (context) => {
    let cleanup
    const root = workspace({ after: (cleanupWorkspace) => (cleanup = cleanupWorkspace) })
    const host = await new BridgePeer(path.join(root, 'host'), 'Windows').open()
    const remote = await new BridgePeer(path.join(root, 'remote'), 'Mobile').open()
    let browser
    context.after(async () => {
      await browser?.close()
      host.close()
      remote.close()
      cleanup()
    })
    host.addPeer(remote.invite())
    remote.addPeer(host.invite())
    host.permissions(remote.keys.pin, ['media'])
    const request = (operation, player, commandId = randomUUID()) =>
      remote.call(host.keys.pin, 'media', { op: operation, id: commandId, player, at: Date.now() })
    const volume = await request('volume')
    assert.ok(Number.isFinite(volume.volume) && typeof volume.muted === 'boolean')
    const title = 'Bridge-' + randomUUID()
    browser = await chromium.launch({
      executablePath:
        process.env.BRIDGE_BROWSER || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      headless: false,
      args: [
        '--disable-background-networking',
        '--no-first-run',
        '--autoplay-policy=no-user-gesture-required',
        '--enable-features=HardwareMediaKeyHandling,MediaSessionService',
      ],
    })
    const page = await browser.newPage()
    await page.route('**/*', (route) =>
      route.request().url() === 'https://bridge.invalid/'
        ? route.fulfill({
            contentType: 'text/html',
            body: '<title>Bridge playback test</title><audio controls></audio>',
          })
        : route.abort(),
    )
    await page.goto('https://bridge.invalid/')
    await page.evaluate(
      async ({ title, audio }) => {
        const player = document.querySelector('audio')
        player.src = audio
        navigator.mediaSession.metadata = new MediaMetadata({ title })
        navigator.mediaSession.setActionHandler('play', () => player.play())
        navigator.mediaSession.setActionHandler('pause', () => player.pause())
        await player.play()
      },
      { title, audio: 'data:audio/wav;base64,' + silentAudio().toString('base64') },
    )
    let target
    for (let attempt = 0; attempt < 6; attempt++) {
      await delay(600)
      const report = await request('status').catch((error) => ({ error: error.message }))
      if (report.title === title) {
        target = report.player
        break
      }
    }
    assert.match(
      target ?? '',
      /^[a-f0-9]{64}$/,
      'Controlled player not available through Windows media controls',
    )
    await assert.rejects(request('toggle', '0'.repeat(64)), /NO_TARGET/)
    const paused = () => page.evaluate(() => document.querySelector('audio').paused)
    assert.equal(await paused(), false)
    const commandId = randomUUID()
    await request('toggle', target, commandId)
    await page.waitForFunction(() => document.querySelector('audio').paused)
    await assert.rejects(request('toggle', target, commandId), /CONFLICT/)
    assert.equal(await paused(), true)
    assert.equal((await request('status', target)).state, 'Paused')
    await request('toggle', target)
    await page.waitForFunction(() => !document.querySelector('audio').paused)
    assert.equal((await request('status', target)).state, 'Playing')
    context.diagnostic(
      'A real isolated Chromium session paused once and resumed. System volume read only.',
    )
  },
)
