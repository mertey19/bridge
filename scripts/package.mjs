import fs from 'node:fs'
import path from 'node:path'
import { createPublicKey } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { hashFile } from '../crates/core/guard.mjs'
const isWindows = process.platform === 'win32'
const runtimeDir = path.resolve('out/runtime')
const runTool = (executable, toolArgs, options = {}) =>
  execFileSync(executable, toolArgs, { stdio: 'inherit', windowsHide: true, ...options })
function copyToRuntime(file, relativePath = file) {
  const destination = path.join(runtimeDir, relativePath)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(file, destination)
}
const csharpCompiler = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'

function buildWindowsHelper(name, target = 'exe', references = []) {
  const executable = 'crates/platform/' + name + '.exe'
  runTool(csharpCompiler, [
    '/nologo',
    '/platform:x64',
    '/target:' + target,
    ...references.map((assembly) => '/r:' + assembly),
    '/out:' + path.resolve(executable),
    path.resolve('crates/platform/' + name + '.cs'),
  ])
  copyToRuntime(executable)
}

if (isWindows) {
  const keyData = process.env.BRIDGE_UPDATE_PUBLIC_KEY
    ? fs.readFileSync(process.env.BRIDGE_UPDATE_PUBLIC_KEY, 'utf8')
    : null
  if (keyData && !keyData.startsWith('-----BEGIN PUBLIC KEY-----'))
    throw Error('Expected an Ed25519 public key')
  const verifier = keyData ? createPublicKey(keyData) : null
  if (verifier && verifier.asymmetricKeyType !== 'ed25519')
    throw Error('Expected an Ed25519 public key')
  const publicKey = verifier?.export({ type: 'spki', format: 'pem' }) ?? null
  buildWindowsHelper('Controller', 'winexe')
  fs.writeFileSync(
    path.join(runtimeDir, 'crates/platform/release.json'),
    JSON.stringify({ version: JSON.parse(fs.readFileSync('package.json')).version, publicKey }),
  )
  buildWindowsHelper('Clipboard')
  buildWindowsHelper('Companion', 'winexe')
  buildWindowsHelper('Volume')
  buildWindowsHelper('Presentation', 'exe', ['System.Web.Extensions.dll'])
  copyToRuntime('scripts/Bridge.cmd', 'Bridge.cmd')
} else if (process.platform === 'darwin') {
  runTool('xcrun', [
    'swiftc',
    '-swift-version',
    '5',
    '-O',
    'crates/platform/TextEditSession.swift',
    '-o',
    'crates/platform/TextEditSession',
  ])
  copyToRuntime('crates/platform/TextEditSession')
}
for (const folder of [
  'crates/core',
  'crates/platform',
  'crates/transport',
  'apps/web',
  'apps/desktop/dist',
  'protocol',
]) {
  for (const file of fs.readdirSync(folder))
    if (/\.(json|mjs|ps1|sql|js|css|woff2|html|svg|txt|png|webmanifest)$/.test(file))
      copyToRuntime(folder + '/' + file)
}
copyToRuntime('apps/desktop/server.mjs')
copyToRuntime('node_modules/tweetnacl/nacl-fast.js', 'apps/web/nacl.cjs')
const phoneWire = path.join(runtimeDir, 'apps/web/phone-wire.mjs')
fs.writeFileSync(
  phoneWire,
  fs.readFileSync(phoneWire, 'utf8').replace("from 'tweetnacl'", "from './nacl.cjs'"),
)
await build({
  entryPoints: ['node_modules/selfsigned/index.js'],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: path.join(runtimeDir, 'crates/transport/certificate.cjs'),
})
const identityModule = path.join(runtimeDir, 'crates/transport/identity.mjs')
fs.writeFileSync(
  identityModule,
  fs.readFileSync(identityModule, 'utf8').replace("from 'selfsigned'", "from './certificate.cjs'"),
)
await build({
  entryPoints: ['node_modules/dns-packet/index.js'],
  platform: 'node',
  format: 'cjs',
  bundle: true,
  minify: true,
  outfile: path.join(runtimeDir, 'crates/transport/dns.cjs'),
})
const discoveryModule = path.join(runtimeDir, 'crates/transport/discovery.mjs')
fs.writeFileSync(
  discoveryModule,
  fs.readFileSync(discoveryModule, 'utf8').replace("from 'dns-packet'", "from './dns.cjs'"),
)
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
    const license = fs
      .readdirSync(name)
      .find((fileName) => /^licen[cs]e(\.(md|txt))?$/i.test(fileName))
    if (license) {
      const licenseText = fs.readFileSync(path.join(name, license), 'utf8')
      notices += (name.endsWith('/inter') ? licenseText.replace(/[ \t]+$/gm, '') : licenseText) + '\n\n'
    }
  }
}
fs.writeFileSync('docs/THIRD_PARTY.md', notices)
copyToRuntime('docs/THIRD_PARTY.md', 'THIRD_PARTY.md')
for (const file of ['README.md', 'docs/SECURITY.md', 'LICENSE'])
  if (fs.existsSync(file)) copyToRuntime(file)
if (isWindows) {
  const archive = path.resolve('out/Bridge-Windows-x64.zip')
  runTool('tar.exe', [
    '-a',
    '-cf',
    archive,
    '--exclude=node.exe',
    '--exclude=RUST-NOTICES.md',
    '--exclude=NODE-LICENSE.txt',
    '-C',
    runtimeDir,
    '.',
  ])
  const installer = 'out/Bridge-Setup-x64-unsigned.exe'
  runTool(csharpCompiler, [
    '/nologo',
    '/platform:x64',
    '/target:winexe',
    '/win32icon:' + path.resolve('apps/desktop/src-tauri/icons/icon.ico'),
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    '/resource:' + archive + ',bridge.zip',
    '/out:' + path.resolve(installer),
    path.resolve('scripts/Setup.cs'),
  ])
  const report = []
  for (const artifact of [archive, installer])
    report.push({
      file: path.basename(artifact),
      size: fs.statSync(artifact).size,
      sha256: await hashFile(artifact),
    })
  fs.writeFileSync('out/SHA256.json', JSON.stringify(report, null, 2))
  console.log(report)
}
