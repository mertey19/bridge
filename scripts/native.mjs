import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { hashFile } from '../crates/core/guard.mjs'

const runtime = path.resolve('out/runtime')
if (!fs.existsSync(path.join(runtime, 'apps/desktop/server.mjs')))
  throw Error('Run npm run package first')
if (process.platform !== 'win32') throw Error('Windows x64 staging only')
const notices = path.resolve('docs/node-' + process.version + '-LICENSE.txt')
if (!fs.existsSync(notices)) {
  const response = await fetch(
    'https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE',
  )
  if (!response.ok) throw Error('Node license unavailable')
  const license = await response.text()
  if (!license.includes('Node.js is licensed')) throw Error('Unexpected Node license')
  fs.writeFileSync(notices, license)
}
const cargo = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--format-version',
      '1',
      '--filter-platform',
      'x86_64-pc-windows-msvc',
    ],
    { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  ),
)
let licenses = '# Windows x64 · Cargo dependencies (including build tools)\n'
for (const dependency of cargo.packages
  .filter((crate) => crate.source)
  .sort((left, right) => left.name.localeCompare(right.name))) {
  const root = path.dirname(dependency.manifest_path)
  licenses +=
    '\n## ' +
    dependency.name +
    ' ' +
    dependency.version +
    ' · ' +
    (dependency.license || 'see package') +
    '\n\n' +
    (dependency.repository || 'https://crates.io/crates/' + dependency.name) +
    '\n\n'
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isFile() && /^(licen[cs]e|copying|notice)([-. _]|$)/i.test(entry.name)) {
      licenses +=
        entry.name + '\n\n' + fs.readFileSync(path.join(root, entry.name), 'utf8') + '\n\n'
    }
  }
}
fs.writeFileSync(path.join(runtime, 'RUST-NOTICES.md'), licenses)
fs.copyFileSync(notices, path.join(runtime, 'NODE-LICENSE.txt'))
fs.copyFileSync(process.execPath, path.join(runtime, 'node.exe'))
if (process.argv.includes('--portable')) {
  const executable = path.resolve('target/release/bridge.exe')
  const archive = path.resolve('out/Bridge-Tauri-Windows-x64.zip')
  execFileSync(
    'tar.exe',
    [
      '-a',
      '-cf',
      archive,
      '-C',
      path.dirname(executable),
      'bridge.exe',
      '-C',
      path.dirname(runtime),
      'runtime',
    ],
    { windowsHide: true },
  )
  console.log(
    JSON.stringify({
      zip: archive,
      bytes: fs.statSync(archive).size,
      sha256: await hashFile(archive),
    }),
  )
}
