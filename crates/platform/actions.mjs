import os from 'node:os'
import fs from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { handleRemoteCommand } from './controller.mjs'

function readCpuTimes() {
  let idle = 0
  let total = 0
  for (const { times } of os.cpus()) {
    idle += times.idle
    for (const duration of Object.values(times)) total += duration
  }
  return { idle, total }
}
let cachedGpuSample
async function sampleGpu() {
  if (process.platform !== 'win32') return { gpu: null, gpuStatus: 'unsupported' }
  try {
    const { stdout } = await promisify(execFile)(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-File',
        fileURLToPath(new URL('gpu.ps1', import.meta.url)),
      ],
      { timeout: 5500, windowsHide: true },
    )
    const utilization = Number(stdout)
    if (!stdout.trim() || !Number.isFinite(utilization) || utilization < 0 || utilization > 100)
      throw Error('INVALID')
    return {
      gpu: utilization,
      gpuStatus: 'available',
      gpuAt: Date.now(),
      gpuSource: 'Windows GPUEngine · busiest engine (%)',
    }
  } catch (error) {
    return { gpu: null, gpuStatus: error.code === 2 ? 'permission' : 'unsupported' }
  }
}
export async function sampleSystem(volumePath, includeGpu = false) {
  if (includeGpu && (!cachedGpuSample || Date.now() - cachedGpuSample.at > 7000))
    cachedGpuSample = { at: Date.now(), result: sampleGpu() }
  const start = readCpuTimes()
  await sleep(500)
  const end = readCpuTimes()
  const elapsed = end.total - start.total
  const idle = end.idle - start.idle
  const disk = fs.statfsSync(volumePath)
  return {
    at: Date.now(),
    cpu: elapsed === 0 ? null : 100 * (1 - idle / elapsed),
    ram: os.totalmem() - os.freemem(),
    ramTotal: os.totalmem(),
    disk: (disk.blocks - disk.bfree) * disk.bsize,
    diskTotal: disk.blocks * disk.bsize,
    ...(includeGpu ? await cachedGpuSample.result : { gpu: null, gpuStatus: 'unsupported' }),
    temperature: null,
    source: 'os.cpus (500 ms), os.freemem, fs.statfs',
    unit: '%, bytes',
  }
}
export { stopControlSession as stopControls } from './controller.mjs'
export async function handlePlatformRequest(peer, pin, action, command) {
  if (action === 'monitor') {
    peer.peer(pin, 'monitor')
    const sample = await sampleSystem(peer.dir, true)
    peer.peer(pin, 'monitor')
    return sample
  }
  if (['media', 'presentation', 'input'].includes(action)) {
    return handleRemoteCommand(peer, pin, action, command)
  }
  throw Error('INVALID')
}
