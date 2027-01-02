import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

export async function webviewLaunch(profile) {
  // The hosted runner owns the WebView cache. Edge may hold it open after Bridge exits.
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP)
    profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'bridge-webview-'))
  else fs.mkdirSync(profile, { recursive: true })
  const reservation = net.createServer().listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const { port } = reservation.address()
  await new Promise((resolve) => reservation.close(resolve))
  return {
    async waitForProfileRelease() {
      if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS === 'true') return
      // WebView2 can still be writing its cache after the Tauri process has exited.
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; $deadline=(Get-Date).AddSeconds(12); " +
            `while(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | ` +
            'Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:BRIDGE_TEST_WEBVIEW) }) {' +
            'if((Get-Date) -gt $deadline){throw "Test WebView2 did not release its profile"}; Start-Sleep -Milliseconds 150 }',
        ],
        {
          env: { ...process.env, BRIDGE_TEST_WEBVIEW: profile },
          windowsHide: true,
          timeout: 16000,
        },
      )
    },
    environment: {
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=' + port,
        '--disable-background-networking',
        '--disable-gpu',
        '--no-first-run',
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
      if (process.env.GITHUB_ACTIONS === 'true') {
        console.error('WebView profile populated:', fs.readdirSync(profile).length > 0)
        const inspect =
          'Get-Process -Id ' +
          child.pid +
          ' | Select-Object Name,SessionId,Responding,MainWindowTitle; Get-CimInstance Win32_Process -Filter "ParentProcessId=' +
          child.pid +
          '" | Format-Table Name,SessionId,ProcessId'
        console.error(
          execFileSync('powershell.exe', ['-NoProfile', '-Command', inspect], {
            windowsHide: true,
            encoding: 'utf8',
            timeout: 8000,
          }),
        )
      }
      throw Error('WebView2 did not open the test endpoint on port ' + port + ' within 45s')
    },
  }
}
