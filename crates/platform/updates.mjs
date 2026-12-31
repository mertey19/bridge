import fs from 'node:fs'
import path from 'node:path'
import { createPublicKey, randomUUID, verify } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { check, hashBytes, hashFile, validateLocalPath } from '../core/guard.mjs'
import { readBody } from '../transport/tls.mjs'

export const installerName = 'Bridge-Tauri-Setup-x64-unsigned.exe'
const feed = 'https://github.com/mertey19/bridge/releases/latest/download/'
const stable = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export function isNewerRelease(candidateVersion, installedVersion) {
  const installedBase = installedVersion.split('-')[0]
  check(stable.test(candidateVersion) && stable.test(installedBase))
  const installed = installedBase.split('.').map(Number)
  const candidate = candidateVersion.split('.').map(Number)
  for (const [position, component] of candidate.entries()) {
    if (component !== installed[position]) return component > installed[position]
  }
  return installedVersion.includes('-')
}

export async function fetchUpdate(config, signal, request = fetch) {
  async function get(name, maxSize) {
    const response = await request(feed + name, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    })
    check(
      response.ok &&
        response.url.startsWith('https://') &&
        Number(response.headers.get('content-length')) <= maxSize,
      'UNAVAILABLE',
    )
    return readBody(response.body, maxSize)
  }
  const key = createPublicKey(config.publicKey)
  check(key.asymmetricKeyType === 'ed25519', 'IDENTITY')
  const manifest = await get('bridge-windows.json', 2048)
  const signature = await get('bridge-windows.sig', 64)
  check(signature.length === 64 && verify(null, manifest, key, signature), 'IDENTITY')
  const { version, sha256, size } = JSON.parse(manifest)
  if (!isNewerRelease(version, config.version)) return null
  check(Number.isSafeInteger(size) && size > 0 && size <= 200 * 1024 * 1024, 'TOO_LARGE')
  const bytes = await get(installerName, size)
  check(bytes.length === size && hashBytes(bytes) === sha256, 'INTEGRITY')
  return { version, bytes, sha256 }
}

export function windowsUpdates(peer) {
  const configFile = new URL('./release.json', import.meta.url)
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : null
  let status = config?.publicKey ? 'off' : 'unconfigured'
  let active, ready, interval
  async function refresh() {
    if (active || ready) return
    const checkNow = (active = new AbortController())
    status = 'checking'
    try {
      const result = await fetchUpdate(config, checkNow.signal)
      if (checkNow.signal.aborted) return
      if (!result) {
        status = 'current'
        return
      }
      const file = path.join(validateLocalPath(peer.cache, true), randomUUID() + '.exe')
      fs.writeFileSync(file, result.bytes, { flag: 'wx', mode: 0o700 })
      ready = { file, version: result.version, sha256: result.sha256 }
      status = 'ready'
    } catch {
      if (!checkNow.signal.aborted) status = 'failed'
    } finally {
      if (active === checkNow) active = null
    }
  }
  function stop() {
    active?.abort()
    active = null
    clearInterval(interval)
    interval = null
    if (ready) {
      try {
        fs.unlinkSync(ready.file)
      } catch {
        /* The installer may already be running. */
      }
      ready = null
    }
  }
  function enable(value) {
    check(config?.publicKey, 'UNAVAILABLE')
    stop()
    peer.setting('updates', value ? '1' : '0')
    status = 'off'
    if (value) {
      void refresh()
      interval = setInterval(refresh, 12 * 3600000)
    }
  }
  if (config?.publicKey && peer.setting('updates') === '1') enable(true)
  return {
    enable,
    stop,
    state: () => ({ status, version: ready?.version, enabled: !!interval }),
    async install() {
      const update = ready
      check(update && !peer.active.size && !peer.receiving.size, 'BUSY')
      check(
        (await hashFile(validateLocalPath(update.file))) === update.sha256 && ready === update,
        'INTEGRITY',
      )
      ready = null
      const process = spawn(update.file, [], { stdio: 'ignore', detached: true })
      await once(process, 'spawn')
      process.unref()
    },
  }
}
