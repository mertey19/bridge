import fs from 'node:fs'
import { crc32, inflateSync } from 'node:zlib'
import { isUtf8 } from 'node:buffer'
import { check, protocol, validateLocalPath } from './guard.mjs'

export function clipboardBounds(bytes, width, height, limits = protocol.clipboard) {
  for (const n of [bytes, width, height]) check(Number.isSafeInteger(n) && n > 0)
  check(
    bytes <= Math.min(protocol.clipboard.maxBytes, limits.maxBytes) &&
      width * height <= Math.min(protocol.clipboard.maxPixels, limits.maxPixels),
    'TOO_LARGE',
  )
}
export function validateClipboard(file, name) {
  const size = fs.statSync(validateLocalPath(file)).size
  check(size <= protocol.clipboard.maxBytes, 'TOO_LARGE')
  const bytes = fs.readFileSync(file)
  if (/\.txt$/i.test(name)) return check(isUtf8(bytes) && !bytes.includes(0))
  check(/\.png$/i.test(name) && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
  const data = []
  let width,
    height,
    depth,
    color,
    bits,
    interlace,
    palette = false,
    finished = false,
    closed = false
  for (let pos = 8; pos < bytes.length;) {
    check(!finished && pos + 12 <= size)
    const length = bytes.readUInt32BE(pos),
      end = pos + 8 + length
    check(
      end + 4 <= size && crc32(bytes.subarray(pos + 4, end)) === bytes.readUInt32BE(end),
      'INTEGRITY',
    )
    const type = bytes.toString('latin1', pos + 4, pos + 8),
      chunk = bytes.subarray(pos + 8, end)
    check(/^[A-Za-z]{4}$/.test(type) && (pos !== 8 || type === 'IHDR'))
    if (type === 'IHDR') {
      check(pos === 8 && length === 13)
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
      clipboardBounds(size, width, height)
      depth = chunk[8]
      color = chunk[9]
      interlace = chunk[12]
      const valid = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
      check(valid[color]?.includes(depth) && chunk[10] === 0 && chunk[11] === 0 && interlace <= 1)
      bits = depth * { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color]
    } else if (type === 'PLTE') {
      check(
        !palette &&
          !data.length &&
          color !== 0 &&
          color !== 4 &&
          length > 0 &&
          length % 3 === 0 &&
          length <= 768,
      )
      palette = true
    } else if (type === 'IDAT') {
      check(!closed && (color !== 3 || palette) && data.length < 65536)
      data.push(chunk)
    } else if (type === 'IEND') {
      check(length === 0 && data.length)
      finished = true
    } else {
      check(/^[a-z]/.test(type))
      if (data.length) closed = true
    }
    pos = end + 4
  }
  check(finished)
  const passes = interlace
    ? [
        [0, 0, 8, 8],
        [4, 0, 8, 8],
        [0, 4, 4, 8],
        [2, 0, 4, 4],
        [0, 2, 2, 4],
        [1, 0, 2, 2],
        [0, 1, 1, 2],
      ]
    : [[0, 0, 1, 1]]
  const layout = passes
    .filter(([x, y]) => width > x && height > y)
    .map(([x, y, dx, dy]) => [
      1 + Math.ceil((Math.ceil((width - x) / dx) * bits) / 8),
      Math.ceil((height - y) / dy),
    ])
  const total = layout.reduce((n, [stride, rows]) => n + stride * rows, 0)
  let decoded
  try {
    decoded = inflateSync(Buffer.concat(data), { maxOutputLength: total })
  } catch {
    throw Error('INTEGRITY')
  }
  check(decoded.length === total, 'INTEGRITY')
  let offset = 0
  for (const [stride, rows] of layout) {
    for (let y = 0; y < rows; y++, offset += stride) check(decoded[offset] <= 4, 'INVALID')
  }
  return { width, height }
}
