import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { hashFile } from '../crates/core/guard.mjs'

const outputDir = path.resolve('out')
const setup = 'Bridge-Tauri-Setup-x64-unsigned.exe'
const version = JSON.parse(fs.readFileSync('package.json')).version
const source = 'Bridge-Source.zip'
const files = [
  'Bridge-Tauri-Windows-x64.zip',
  setup,
  'Bridge-Windows-x64.zip',
  'Bridge-Setup-x64-unsigned.exe',
  source,
]
fs.copyFileSync(
  path.resolve('target/release/bundle/nsis', 'Bridge_' + version + '_x64-setup.exe'),
  path.join(outputDir, setup),
)
const archive = path.join(outputDir, source)
const exclude = [
  'docs/evidence',
  'apps/desktop/dist',
  'apps/desktop/src-tauri/gen',
  '*.exe',
  'apps/apple/Signing.yml',
  'apps/apple/App/Info.plist',
  'apps/apple/Share/Info.plist',
  'crates/platform/TextEditSession',
  '*.xcconfig',
  '*.xcodeproj',
  '*.pem',
  '*.pfx',
  '*.key',
  '*.sqlite*',
  '*.mobileprovision',
  '.env*',
  '.DS_Store',
  '*.xcuserstate',
  '*.p12',
]
execFileSync(
  'tar.exe',
  [
    '-a',
    '-cf',
    archive,
    ...exclude.map((pattern) => '--exclude=' + pattern),
    '.github',
    '.gitignore',
    '.gitattributes',
    'apps',
    'crates',
    'docs',
    'protocol',
    'scripts',
    'tests',
    'tools',
    'Cargo.toml',
    'Cargo.lock',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'eslint.config.js',
    'LICENSE',
    'README.md',
  ],
  { windowsHide: true },
)
const names = execFileSync('tar.exe', ['-tf', archive], {
  windowsHide: true,
  encoding: 'utf8',
}).split(/\r?\n/)
for (const name of names) {
  if (
    /(^|\/)(\.build|target|node_modules|out|Signing\.yml)(\/|$)|\.(exe|key|pfx|pem|sqlite.*)$/i.test(
      name,
    )
  )
    throw Error('Unexpected archive entry: ' + name)
}
for (const name of [
  'Cargo.lock',
  'package-lock.json',
  'apps/desktop/src-tauri/src/main.rs',
  'apps/apple/project.yml',
  'tests/native.e2e.mjs',
  'docs/VERIFICATION.md',
])
  if (!names.includes(name)) throw Error('Missing ' + name)
const report = []
for (const file of files) {
  const artifactPath = path.join(outputDir, file)
  report.push({ file, size: fs.statSync(artifactPath).size, sha256: await hashFile(artifactPath) })
}
fs.writeFileSync(
  path.join(outputDir, 'SHA256SUMS'),
  report.map((row) => row.sha256 + '  ' + row.file).join('\n') + '\n',
)
fs.writeFileSync(path.join(outputDir, 'RELEASE.json'), JSON.stringify(report, null, 2) + '\n')
console.table(report)
