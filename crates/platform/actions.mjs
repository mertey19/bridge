import os from 'node:os'
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { handleRemoteCommand, stop } from './controller.mjs'
function readCpuTimes() {
  const list = os.cpus()
  return list.reduce(
    ([idle, total], c) => [
      idle + c.times.idle,
      total + Object.values(c.times).reduce((a, b) => a + b, 0),
    ],
    [0, 0],
  )
}
let gpuRead
async function gpuSample() {
  if (process.platform !== 'win32') return { gpu: null, gpuStatus: 'unsupported' }
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('gpu.ps1', import.meta.url))],
      { timeout: 5500, windowsHide: true },
    )
    const n = Number(stdout)
    if (!stdout.trim() || !Number.isFinite(n) || n < 0 || n > 100) throw Error('INVALID')
    return {
      gpu: n,
      gpuStatus: 'available',
      gpuAt: Date.now(),
      gpuSource: 'Windows GPUEngine · busiest engine (%)',
    }
  } catch (e) {
    return { gpu: null, gpuStatus: e.code === 2 ? 'permission' : 'unsupported' }
  }
}
export async function sampleSystem(dir, includeGpu = false) {
  if (includeGpu && (!gpuRead || Date.now() - gpuRead.at > 7000))
    gpuRead = { at: Date.now(), result: gpuSample() }
  const [a, b] = readCpuTimes()
  await sleep(500)
  const [c, d] = readCpuTimes()
  const disk = fs.statfsSync(dir)
  return {
    at: Date.now(),
    cpu: d === b ? null : 100 * (1 - (c - a) / (d - b)),
    ram: os.totalmem() - os.freemem(),
    ramTotal: os.totalmem(),
    disk: (disk.blocks - disk.bfree) * disk.bsize,
    diskTotal: disk.blocks * disk.bsize,
    ...(includeGpu ? await gpuRead.result : { gpu: null, gpuStatus: 'unsupported' }),
    temperature: null,
    source: 'os.cpus (500 ms), os.freemem, fs.statfs',
    unit: '%, bytes',
  }
}
export function stopControls(peer, pin) {
  stop(peer, pin)
}
export async function handlePlatformRequest(peer, pin, action, command) {
  if (action === 'monitor') {
    peer.peer(pin, 'monitor')
    const data = await sampleSystem(peer.dir, true)
    peer.peer(pin, 'monitor')
    return data
  }
  if (['media', 'presentation', 'input'].includes(action)) {
    return handleRemoteCommand(peer, pin, action, command)
  }
  throw Error('INVALID')
}
