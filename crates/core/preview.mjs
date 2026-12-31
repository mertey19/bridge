import fs from 'node:fs'
import { isUtf8 } from 'node:buffer'
import { check, hashBytes, validateLocalPath } from './guard.mjs'
import { validateClipboardBytes } from './clipboard.mjs'

export function previewFile(peer, id) {
  const transfer = peer.job(id, null, 'in')
  check(transfer.status === 'done' && transfer.kind === 'file' && transfer.file, 'UNAVAILABLE')
  peer.peer(transfer.pin, 'file')
  const file = validateLocalPath(transfer.file)
  const stat = fs.lstatSync(file)
  check(stat.nlink === 1 && stat.size === transfer.size, 'INTEGRITY')
  const image = /\.(png|jpe?g)$/i.test(transfer.name)
  check(
    image || /\.(txt|csv|json|md|log|xml|yaml|yml|js|ts|py|rs|css)$/i.test(transfer.name),
    'UNSUPPORTED',
  )
  check(stat.size <= (image ? 5 * 1024 * 1024 : 128 * 1024), 'TOO_LARGE')
  const bytes = fs.readFileSync(file)
  check(hashBytes(bytes) === transfer.sha, 'INTEGRITY')
  if (!image) {
    check(isUtf8(bytes) && !bytes.includes(0))
    return { text: bytes.toString('utf8') }
  }
  const png = /\.png$/i.test(transfer.name)
  if (png) validateClipboardBytes(bytes, transfer.name)
  else validateJpegSize(bytes)
  return { image: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64') }
}

function validateJpegSize(bytes) {
  check(bytes[0] === 255 && bytes[1] === 216)
  let offset = 2
  while (offset + 9 < bytes.length) {
    check(bytes[offset] === 255)
    const marker = bytes[offset + 1]
    const length = bytes.readUInt16BE(offset + 2)
    check(length >= 2 && offset + length + 2 <= bytes.length)
    if ([192, 193, 194].includes(marker)) {
      check(length >= 8)
      const pixels = bytes.readUInt16BE(offset + 5) * bytes.readUInt16BE(offset + 7)
      return check(pixels > 0 && pixels <= 36000000, 'TOO_LARGE')
    }
    offset += 2 + length
  }
  throw Error('INVALID')
}
