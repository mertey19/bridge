import net from 'node:net'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

export async function webviewLaunch(profile) {
  const reservation = net.createServer().listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const { port } = reservation.address()
  await new Promise((resolve) => reservation.close(resolve))
  return {
    environment: {
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=' + port,
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
      ].join(' '),
    },
    async connect(child) {
      const endpoint = 'http://127.0.0.1:' + port
      const deadline = Date.now() + 45000
      while (Date.now() < deadline) {
        if (child.exitCode !== null) throw Error('Bridge exited during startup: ' + child.exitCode)
        const version = await fetch(endpoint + '/json/version', {
          signal: AbortSignal.timeout(900),
        })
          .then((response) => response.json())
          .catch(() => null)
        if (version?.webSocketDebuggerUrl)
          return chromium.connectOverCDP(endpoint, { timeout: 10000 })
        await sleep(200)
      }
      throw Error('WebView2 did not open the test endpoint on port ' + port + ' within 45s')
    },
  }
}
