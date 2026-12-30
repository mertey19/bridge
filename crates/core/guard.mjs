import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isIPv4 } from 'node:net'
import protocol from '../../protocol/v1.json' with { type: 'json' }
export { protocol }
export function check(ok, code = 'INVALID') {
  if (!ok) throw new Error(code)
}
export function protocolErrorCode(e) {
  return protocol.errors.includes(e.message) ? e.message : e.code === 'ENOSPC' ? 'SPACE' : 'UNAVAILABLE'
}
export function isPrivateAddress(host) {
  return (
    isIPv4(host) && /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)/.test(host)
  )
}
export function endpoint({ host, port, pin }) {
  check(isPrivateAddress(host) && Number.isInteger(port) && port > 0 && port <= 65535 && isSha256(pin))
  return { host, port, pin }
}
export const isSha256 = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
export const isTransferId = (x) =>
  typeof x === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x)
export function validateFileName(name) {
  check(
    typeof name === 'string' &&
      name.length > 0 &&
      Buffer.byteLength(name) <= 200 &&
      !/[\/\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name) &&
      !/[. ]$/.test(name),
  )
  check(
    !/^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name) &&
      !/^\.bridge/i.test(name),
  )
  return name.normalize('NFC')
}
export const filenameKey = (name) => name.normalize('NFC').toUpperCase()
export function validateLocalPath(name, dir = false) {
  const full = path.resolve(name)
  let p = full
  while (true) {
    const stat = fs.lstatSync(p)
    check(!stat.isSymbolicLink() && (p === full && !dir ? stat.isFile() : stat.isDirectory()), 'DENIED')
    if (path.dirname(p) === p) break
    p = path.dirname(p)
  }
  return full
}
export function availablePath(dir, name) {
  validateLocalPath(dir, true)
  const entries = new Set(fs.readdirSync(dir).map(filenameKey))
  const { name: base, ext } = path.parse(validateFileName(name))
  for (let i = 0; i < 10000; i++) {
    const candidate = i ? base + ' (' + i + ')' + ext : base + ext
    if (!entries.has(filenameKey(candidate))) return path.join(dir, candidate)
  }
  throw Error('CONFLICT')
}
export function parseWebLink(str) {
  check(
    typeof str === 'string' &&
      str.length <= 8192 &&
      /^https?:\/\/[^/\\@?#\s]+(?:[/?#]|$)/i.test(str) &&
      !/[\\\x00-\x20\x7f\u202a-\u202e\u2066-\u2069]/.test(str),
  )
  let u
  try {
    u = new URL(str)
  } catch {
    throw Error('INVALID')
  }
  check(!u.username && !u.password && u.hostname && !u.hostname.endsWith('.'))
  return u.href
}
export function hashBytes(data) {
  return createHash('sha256').update(data).digest('hex')
}
export async function hashFile(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(validateLocalPath(file), {
    highWaterMark: protocol.chunk,
  }))
    hash.update(chunk)
  return hash.digest('hex')
}
export function validateOffer(m) {
  check(
    isTransferId(m.id) &&
      Number.isSafeInteger(m.size) &&
      m.size >= 0 &&
      m.size <= protocol.maxFile &&
      isSha256(m.sha),
  )
  check(['file', 'clipboard', 'link'].includes(m.kind))
  if (m.kind === 'clipboard') {
    check(m.size <= protocol.clipboard.maxBytes,'TOO_LARGE')
    check(/\.(txt|png)$/i.test(m.name))
  }
  if (m.kind === 'link') check(m.size <= 8192)
  return { id: m.id, name: validateFileName(m.name), size: m.size, sha: m.sha, kind: m.kind }
}
