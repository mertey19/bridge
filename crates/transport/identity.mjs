import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { X509Certificate, randomUUID } from 'node:crypto'
import selfsigned from 'selfsigned'
import { hashBytes, check } from '../core/guard.mjs'

function protectPrivateKey(value, decrypt) {
  const method = decrypt ? 'Unprotect' : 'Protect'
  const script = `$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.Security; $inputBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${method}($inputBytes,$null,"CurrentUser"))`
  return Buffer.from(
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      input: Buffer.from(value).toString('base64'),
      windowsHide: true,
      encoding: 'utf8',
    }).trim(),
    'base64',
  )
}
async function createIdentity() {
  const credentials = await selfsigned.generate(
    [{ name: 'commonName', value: 'Bridge-' + randomUUID() }],
    {
      keyType: 'ec',
      algorithm: 'sha256',
      notAfterDate: new Date(Date.now() + 5 * 365 * 86400000),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true },
        { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
      ],
    },
  )
  return { cert: credentials.cert, key: credentials.private }
}
export async function loadIdentity(profileDir) {
  const file = path.join(profileDir, 'identity.json')
  if (!fs.existsSync(file)) {
    const { key, cert } = await createIdentity()
    let sealed
    if (process.platform === 'win32') sealed = protectPrivateKey(key, false).toString('base64')
    else if (process.platform === 'darwin') {
      sealed = randomUUID()
      const encodedKey = Buffer.from(key).toString('base64')
      execFileSync('/usr/bin/security', ['-i'], {
        input: `add-generic-password -a ${sealed} -s BridgeLocal -w ${encodedKey}\n`,
        stdio: ['pipe', 'ignore', 'pipe'],
      })
    } else throw Error('UNAVAILABLE')
    fs.writeFileSync(file, JSON.stringify({ cert, sealed }), { flag: 'wx', mode: 0o600 })
  }
  const { cert, sealed } = JSON.parse(fs.readFileSync(file))
  let key
  if (process.platform === 'win32') key = protectPrivateKey(Buffer.from(sealed, 'base64'), true)
  else {
    check(process.platform === 'darwin')
    key = Buffer.from(
      execFileSync(
        '/usr/bin/security',
        ['find-generic-password', '-a', sealed, '-s', 'BridgeLocal', '-w'],
        { encoding: 'utf8' },
      ).trim(),
      'base64',
    )
  }
  return { key, cert, pin: hashBytes(new X509Certificate(cert).raw) }
}
export function certificatePin(socket) {
  const cert = socket.getPeerCertificate()
  check(
    cert?.raw &&
      Date.parse(cert.valid_from) <= Date.now() &&
      Date.parse(cert.valid_to) > Date.now(),
    'IDENTITY',
  )
  return hashBytes(cert.raw)
}
