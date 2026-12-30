import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isIPv4 } from 'node:net'
import protocol from '../../protocol/v1.json' with { type: 'json' }
export { protocol }
export function check(condition, code = 'INVALID') {
  if (!condition) throw new Error(code)
}
export function protocolErrorCode(error) {
  return protocol.errors.includes(error.message)
    ? error.message
    : error.code === 'ENOSPC'
      ? 'SPACE'
      : 'UNAVAILABLE'
}
export function isPrivateAddress(host) {
  return (
    isIPv4(host) &&
    /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|169\.254\.)/.test(host)
  )
}
export function endpoint({ host, port, pin }) {
  check(
    isPrivateAddress(host) && Number.isInteger(port) && port > 0 && port <= 65535 && isSha256(pin),
  )
  return { host, port, pin }
}
export const isSha256 = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const isTransferId = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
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
export function validateLocalPath(inputPath, expectDirectory = false) {
  const absolutePath = path.resolve(inputPath)
  let currentPath = absolutePath
  while (true) {
    const stat = fs.lstatSync(currentPath)
    check(
      !stat.isSymbolicLink() &&
        (currentPath === absolutePath && !expectDirectory ? stat.isFile() : stat.isDirectory()),
      'DENIED',
    )
    if (path.dirname(currentPath) === currentPath) break
    currentPath = path.dirname(currentPath)
  }
  return absolutePath
}
export function availablePath(directory, name) {
  validateLocalPath(directory, true)
  const entries = new Set(fs.readdirSync(directory).map(filenameKey))
  const { name: base, ext } = path.parse(validateFileName(name))
  for (let suffix = 0; suffix < 10000; suffix++) {
    const candidate = suffix ? base + ' (' + suffix + ')' + ext : base + ext
    if (!entries.has(filenameKey(candidate))) return path.join(directory, candidate)
  }
  throw Error('CONFLICT')
}
export function parseWebLink(link) {
  check(
    typeof link === 'string' &&
      link.length <= 8192 &&
      /^https?:\/\/[^/\\@?#\s]+(?:[/?#]|$)/i.test(link) &&
      !/[\\\x00-\x20\x7f\u202a-\u202e\u2066-\u2069]/.test(link),
  )
  let url
  try {
    url = new URL(link)
  } catch {
    throw Error('INVALID')
  }
  check(!url.username && !url.password && url.hostname && !url.hostname.endsWith('.'))
  return url.href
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
export function validateOffer(offer) {
  check(
    isTransferId(offer.id) &&
      Number.isSafeInteger(offer.size) &&
      offer.size >= 0 &&
      offer.size <= protocol.maxFile &&
      isSha256(offer.sha),
  )
  check(['file', 'clipboard', 'link'].includes(offer.kind))
  if (offer.kind === 'clipboard') {
    check(offer.size <= protocol.clipboard.maxBytes, 'TOO_LARGE')
    check(/\.(txt|png)$/i.test(offer.name))
  }
  if (offer.kind === 'link') check(offer.size <= 8192)
  return {
    id: offer.id,
    name: validateFileName(offer.name),
    size: offer.size,
    sha: offer.sha,
    kind: offer.kind,
  }
}
