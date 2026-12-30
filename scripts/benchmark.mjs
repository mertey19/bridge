import { BridgePeer } from '../crates/transport/peer.mjs'
import { protocol, hashFile } from '../crates/core/guard.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
const dir = fs.mkdtempSync(path.resolve('.build/bench-'))
const a = await new BridgePeer(path.join(dir, 'A'), 'A').open()
const b = await new BridgePeer(path.join(dir, 'B'), 'B').open()
const results = []
try {
  a.addPeer(b.invite())
  b.addPeer(a.invite())
  const usage = process.cpuUsage(),
    t0 = performance.now()
  await sleep(1500)
  const dt = performance.now() - t0,
    idle = process.cpuUsage(usage)
  const rss = process.memoryUsage().rss
  for (const size of [8, 32]) {
    const file = path.join(dir, size + '.bin')
    for (let n = 0; n < size * 1024 ** 2; n += protocol.chunk)
      fs.appendFileSync(file, randomBytes(protocol.chunk))
    const id = await a.queue(b.keys.pin, file)
    await a.send(id)
    b.control(id, 'accept')
    let active = true,
      peak = 0
    const intervals = [],
      start = performance.now()
    const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 10)
    const watch = (async () => {
      while (active) {
        const t = performance.now()
        await a.call(b.keys.pin, 'hello')
        intervals.push(performance.now() - t)
        await sleep(12)
      }
    })()
    const result = await a.send(id)
    const ms = performance.now() - start
    active = false
    clearInterval(sampler)
    await watch
    assert.equal(result.sent, size * 1024 ** 2)
    assert.equal(await hashFile(file), await hashFile(path.join(b.inbox, path.basename(file))))
    intervals.sort((a, b) => a - b)
    results.push({
      bytes: result.sent,
      ms,
      MiBperSecond: (size * 1000) / ms,
      peakRSS: peak,
      n: intervals.length,
      helloMilliseconds: {
        p50: intervals[Math.floor(intervals.length * 0.5)],
        p95: intervals[Math.floor(intervals.length * 0.95)],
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
        idle: { sampleMs: dt, cpuOneCorePercent: (idle.user + idle.system) / dt / 10, rss },
        results,
      },
      null,
      2,
    ),
  )
} finally {
  a.close()
  b.close()
  if (path.dirname(dir) === path.resolve('.build') && path.basename(dir).startsWith('bench-'))
    fs.rmSync(dir, { recursive: true, force: true })
}
