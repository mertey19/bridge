import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { sampleSystem } from '../crates/platform/actions.mjs'
import os from 'node:os'
const child = spawn('.build/Metrics.exe', [], { windowsHide: true })
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
if ((await lines.next()).value !== 'ready') throw Error('Win32')
child.stdin.end('sample\n')
const measured = await sampleSystem('.')
const cpu = Number((await lines.next()).value)
const ram = Number((await lines.next()).value)
console.log(
  JSON.stringify(
    {
      os: os.release(),
      model: os.cpus()[0].model,
      measured,
      reference: { name: 'Win32 GetSystemTimes + GlobalMemoryStatusEx · 500 ms', cpu, ram },
      difference: { cpuPoints: measured.cpu - cpu, bytes: measured.ram - ram },
    },
    null,
    2,
  ),
)
