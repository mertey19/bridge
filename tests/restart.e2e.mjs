import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { workspace } from './support.mjs'

async function launchDesktop(program, root, launchIndex) {
  const webview = path.join(root, 'view-' + launchIndex)
  const child = spawn(program, [], {
    cwd: path.dirname(program),
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      BRIDGE_BIND: '127.0.0.1',
      BRIDGE_PORT: '0',
      BRIDGE_DISCOVERY: '0',
      BRIDGE_PROFILE_DIR: path.join(root, 'profile'),
      BRIDGE_DEVICE_NAME: 'Restart test',
      WEBVIEW2_USER_DATA_FOLDER: webview,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --disable-background-networking --disable-sync',
    },
  })
  let browser
  const exit = once(child, 'exit')
  try {
    const deadline = Date.now() + 25000
    while (Date.now() < deadline && !browser) {
      assert.equal(child.exitCode, null)
      for (const sub of ['', 'EBWebView']) {
        const file = path.join(webview, sub, 'DevToolsActivePort')
        if (!fs.existsSync(file)) continue
        const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0])
        if (port > 0 && port <= 65535) {
          browser = await chromium.connectOverCDP('http://127.0.0.1:' + port)
          break
        }
      }
      if (!browser) await sleep(125)
    }
    assert.ok(browser)
    let page
    while (!page && Date.now() < deadline) {
      page = browser
        .contexts()
        .flatMap((browserContext) => browserContext.pages())
        .find((candidatePage) => candidatePage.url().includes('tauri.localhost'))
      if (!page) await sleep(125)
    }
    assert.ok(page)
    await page.getByRole('button', { name: /^(Ayarlar|Settings)$/ }).click({ timeout: 10000 })
    await page.getByRole('button', { name: /^(Tam çıkış|Quit)$/ }).click({ timeout: 10000 })
    while (child.exitCode === null && Date.now() < deadline) await sleep(125)
    assert.equal(child.exitCode, 0)
  } finally {
    if (child.exitCode === null) child.kill()
    await exit
    if (browser?.isConnected()) await browser.close()
  }
}
test(
  'Windows package · two complete launches preserve identity and inbox',
  { timeout: 75000 },
  async (context) => {
    const program = path.resolve(process.env.BRIDGE_EXE || 'target/release/bridge.exe')
    assert.ok(fs.existsSync(program))
    const root = process.env.BRIDGE_INSTALL_FIXTURE || workspace(context)
    if (process.env.BRIDGE_INSTALL_FIXTURE) {
      assert.equal(process.env.GITHUB_ACTIONS, 'true')
      assert.equal(process.env.BRIDGE_RUNNER, 'github-hosted')
      assert.equal(path.dirname(root), path.resolve(process.env.RUNNER_TEMP))
      assert.ok(/^bridge-install-[a-f0-9-]{36}$/.test(path.basename(root)))
    }
    const profile = path.join(root, 'profile')
    const marker = path.join(profile, 'Inbox', 'restart-test.txt')
    const identity = path.join(profile, 'identity.json')
    const before = fs.existsSync(identity) && fs.readFileSync(identity)
    await launchDesktop(program, root, 1)
    const initial = fs.readFileSync(identity)
    if (before) assert.deepEqual(initial, before)
    else fs.writeFileSync(marker, 'test data', { flag: 'wx' })
    await launchDesktop(program, root, 2)
    assert.deepEqual(fs.readFileSync(identity), initial)
    assert.equal(fs.readFileSync(marker, 'utf8'), 'test data')
  },
)
