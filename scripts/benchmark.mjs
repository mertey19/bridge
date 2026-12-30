import { BridgePeer } from '../crates/transport/peer.mjs'
import { protocol, hashFile } from '../crates/core/guard.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
const benchmarkDir = fs.mkdtempSync(path.resolve('.build/bench-'))
const sender = await new BridgePeer(path.join(benchmarkDir, 'A'), 'A').open()
const receiver = await new BridgePeer(path.join(benchmarkDir, 'B'), 'B').open()
const results = []
try {
  sender.addPeer(receiver.invite())
  receiver.addPeer(sender.invite())
  const initialCpuUsage = process.cpuUsage(),
    idleStartedAt = performance.now()
  await sleep(1500)
  const idleDurationMs = performance.now() - idleStartedAt,
    idle = process.cpuUsage(initialCpuUsage)
  const rss = process.memoryUsage().rss
  for (const sizeMiB of [8, 32]) {
    const file = path.join(benchmarkDir, sizeMiB + '.bin')
    for (let offset = 0; offset < sizeMiB * 1024 ** 2; offset += protocol.chunk)
      fs.appendFileSync(file, randomBytes(protocol.chunk))
    const transferId = await sender.queue(receiver.keys.pin, file)
    await sender.send(transferId)
    receiver.control(transferId, 'accept')
    let active = true,
      peakRss = 0
    const latencies = [],
      transferStartedAt = performance.now()
    const sampler = setInterval(() => (peakRss = Math.max(peakRss, process.memoryUsage().rss)), 10)
    const measureLatency = (async () => {
      while (active) {
        const requestStartedAt = performance.now()
        await sender.call(receiver.keys.pin, 'hello')
        latencies.push(performance.now() - requestStartedAt)
        await sleep(12)
      }
    })()
    const result = await sender.send(transferId)
    const durationMs = performance.now() - transferStartedAt
    active = false
    clearInterval(sampler)
    await measureLatency
    assert.equal(result.sent, sizeMiB * 1024 ** 2)
    assert.equal(
      await hashFile(file),
      await hashFile(path.join(receiver.inbox, path.basename(file))),
    )
    latencies.sort((left, right) => left - right)
    results.push({
      bytes: result.sent,
      ms: durationMs,
      MiBperSecond: (sizeMiB * 1000) / durationMs,
      peakRSS: peakRss,
      n: latencies.length,
      helloMilliseconds: {
        p50: latencies[Math.floor(latencies.length * 0.5)],
        p95: latencies[Math.floor(latencies.length * 0.95)],
      },
    })
  }
  console.log(
    JSON.stringify(
      {
        os: os.release(),
        cpu: os.cpus()[0].model.trim(),
        ram: os.totalmem(),
        transport: '2 peers in 1 node process, IPv4 loopback, TLS 1.3, 4 MiB negotiated batch',
        node: process.version,
        idle: {
          sampleMs: idleDurationMs,
          cpuOneCorePercent: (idle.user + idle.system) / idleDurationMs / 10,
          rss,
        },
        results,
      },
      null,
      2,
    ),
  )
} finally {
  sender.close()
  receiver.close()
  if (
    path.dirname(benchmarkDir) === path.resolve('.build') &&
    path.basename(benchmarkDir).startsWith('bench-')
  )
    fs.rmSync(benchmarkDir, { recursive: true, force: true })
}
