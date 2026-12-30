import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { hashFile } from '../crates/core/guard.mjs'
const win = process.platform === 'win32'
const out = path.resolve('out/runtime')
const run = (exe, args, opts = {}) =>
  execFileSync(exe, args, { stdio: 'inherit', windowsHide: true, ...opts })
function copy(file, to = file) {
  const dest = path.join(out, to)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(file, dest)
}
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
if (win) {
  run(csc, [
    '/nologo',
    '/platform:x64',
    '/target:winexe',
    '/out:' + path.resolve('crates/platform/Controller.exe'),
    path.resolve('crates/platform/Controller.cs'),
  ])
  copy('crates/platform/Controller.exe')
  run(csc, [
    '/nologo',
    '/platform:x64',
    '/target:exe',
    '/out:' + path.resolve('crates/platform/Clipboard.exe'),
    path.resolve('crates/platform/Clipboard.cs'),
  ])
  copy('crates/platform/Clipboard.exe')
  run(csc, [
    '/nologo',
    '/platform:x64',
    '/target:exe',
    '/out:' + path.resolve('crates/platform/Volume.exe'),
    path.resolve('crates/platform/Volume.cs'),
  ])
  copy('crates/platform/Volume.exe')
  run(csc, [
    '/nologo',
    '/platform:x64',
    '/target:exe',
    '/r:System.Web.Extensions.dll',
    '/out:' + path.resolve('crates/platform/Presentation.exe'),
    path.resolve('crates/platform/Presentation.cs'),
  ])
  copy('crates/platform/Presentation.exe')
  copy('scripts/Bridge.cmd', 'Bridge.cmd')
} else if (process.platform === 'darwin') {
  run('xcrun', [
    'swiftc',
    '-swift-version',
    '5',
    '-O',
    'crates/platform/TextEditSession.swift',
    '-o',
    'crates/platform/TextEditSession',
  ])
  copy('crates/platform/TextEditSession')
}
for (const folder of [
  'crates/core',
  'crates/platform',
  'crates/transport',
  'apps/web',
  'apps/desktop/dist',
  'protocol',
]) {
  for (const f of fs.readdirSync(folder))
    if (/\.(json|mjs|ps1|sql|js|css|html|svg|txt)$/.test(f)) copy(folder + '/' + f)
}
copy('apps/desktop/server.mjs')
await build({
  entryPoints: ['node_modules/selfsigned/index.js'],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: path.join(out, 'crates/transport/certificate.cjs'),
})
const id = path.join(out, 'crates/transport/identity.mjs')
fs.writeFileSync(
  id,
  fs.readFileSync(id, 'utf8').replace("from 'selfsigned'", "from './certificate.cjs'"),
)
await build({
  entryPoints: ['node_modules/dns-packet/index.js'],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: path.join(out, 'crates/transport/dns.cjs'),
})
const dns = path.join(out, 'crates/transport/discovery.mjs')
fs.writeFileSync(dns, fs.readFileSync(dns, 'utf8').replace("from 'dns-packet'", "from './dns.cjs'"))
let notices = '# Bridge · npm\n\n'
for (const [name, info] of Object.entries(
  JSON.parse(fs.readFileSync('package-lock.json')).packages,
)) {
  if (!name) continue
  notices +=
    '## ' +
    name.replace(/^node_modules\//, '') +
    ' ' +
    info.version +
    ' · ' +
    (info.license || 'see package') +
    (info.dev ? ' · dev' : '') +
    '\n\n'
  if (fs.existsSync(name)) {
    const license = fs.readdirSync(name).find((x) => /^licen[cs]e(\.(md|txt))?$/i.test(x))
    if (license) notices += fs.readFileSync(path.join(name, license), 'utf8') + '\n\n'
  }
}
fs.writeFileSync('docs/THIRD_PARTY.md', notices)
copy('docs/THIRD_PARTY.md', 'THIRD_PARTY.md')
for (const file of ['README.md', 'docs/SECURITY.md', 'LICENSE']) if (fs.existsSync(file)) copy(file)
if (win) {
  const zip = path.resolve('out/Bridge-Windows-x64.zip')
  run('tar.exe', [
    '-a',
    '-cf',
    zip,
    '--exclude=node.exe',
    '--exclude=RUST-NOTICES.md',
    '--exclude=NODE-LICENSE.txt',
    '-C',
    out,
    '.',
  ])
  const exe = 'out/Bridge-Setup-x64-unsigned.exe'
  run(csc, [
    '/nologo',
    '/platform:x64',
    '/target:winexe',
    '/win32icon:' + path.resolve('apps/desktop/src-tauri/icons/icon.ico'),
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    '/resource:' + zip + ',bridge.zip',
    '/out:' + path.resolve(exe),
    path.resolve('scripts/Setup.cs'),
  ])
  const report = []
  for (const f of [zip, exe])
    report.push({ file: path.basename(f), size: fs.statSync(f).size, sha256: await hashFile(f) })
  fs.writeFileSync('out/SHA256.json', JSON.stringify(report, null, 2))
  console.log(report)
}
