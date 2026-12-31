import fs from 'node:fs'
import { crc32, inflateSync } from 'node:zlib'
import { isUtf8 } from 'node:buffer'
import { check, protocol, validateLocalPath } from './guard.mjs'

export function clipboardBounds(bytes, width, height, limits = protocol.clipboard) {
  for (const value of [bytes, width, height]) check(Number.isSafeInteger(value) && value > 0)
  check(
    bytes <= Math.min(protocol.clipboard.maxBytes, limits.maxBytes) &&
      width * height <= Math.min(protocol.clipboard.maxPixels, limits.maxPixels),
    'TOO_LARGE',
  )
}
export function validateClipboard(file, name) {
  const size = fs.statSync(validateLocalPath(file)).size
  check(size <= protocol.clipboard.maxBytes, 'TOO_LARGE')
  return validateClipboardBytes(fs.readFileSync(file), name)
}
export function validateClipboardBytes(bytes, name) {
  const size = bytes.length
  check(size <= protocol.clipboard.maxBytes, 'TOO_LARGE')
  if (/\.txt$/i.test(name)) return check(isUtf8(bytes) && !bytes.includes(0))
  check(/\.png$/i.test(name) && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
  const imageChunks = []
  let width,
    height,
    bitDepth,
    colorType,
    bitsPerPixel,
    interlace,
    hasPalette = false,
    foundEnd = false,
    imageDataClosed = false
  for (let chunkStart = 8; chunkStart < bytes.length;) {
    check(!foundEnd && chunkStart + 12 <= size)
    const length = bytes.readUInt32BE(chunkStart),
      checksumOffset = chunkStart + 8 + length
    check(
      checksumOffset + 4 <= size &&
        crc32(bytes.subarray(chunkStart + 4, checksumOffset)) ===
          bytes.readUInt32BE(checksumOffset),
      'INTEGRITY',
    )
    const type = bytes.toString('latin1', chunkStart + 4, chunkStart + 8),
      chunk = bytes.subarray(chunkStart + 8, checksumOffset)
    check(/^[A-Za-z]{4}$/.test(type) && (chunkStart !== 8 || type === 'IHDR'))
    if (type === 'IHDR') {
      check(chunkStart === 8 && length === 13)
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
      clipboardBounds(size, width, height)
      bitDepth = chunk[8]
      colorType = chunk[9]
      interlace = chunk[12]
      const allowedDepths = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16],
      }
      check(
        allowedDepths[colorType]?.includes(bitDepth) &&
          chunk[10] === 0 &&
          chunk[11] === 0 &&
          interlace <= 1,
      )
      bitsPerPixel = bitDepth * { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]
    } else if (type === 'PLTE') {
      check(
        !hasPalette &&
          !imageChunks.length &&
          colorType !== 0 &&
          colorType !== 4 &&
          length > 0 &&
          length % 3 === 0 &&
          length <= 768,
      )
      hasPalette = true
    } else if (type === 'IDAT') {
      check(!imageDataClosed && (colorType !== 3 || hasPalette) && imageChunks.length < 65536)
      imageChunks.push(chunk)
    } else if (type === 'IEND') {
      check(length === 0 && imageChunks.length)
      foundEnd = true
    } else {
      check(/^[a-z]/.test(type))
      if (imageChunks.length) imageDataClosed = true
    }
    chunkStart = checksumOffset + 4
  }
  check(foundEnd)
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
    .filter(([startX, startY]) => width > startX && height > startY)
    .map(([startX, startY, stepX, stepY]) => [
      1 + Math.ceil((Math.ceil((width - startX) / stepX) * bitsPerPixel) / 8),
      Math.ceil((height - startY) / stepY),
    ])
  const decodedSize = layout.reduce((byteCount, [stride, rows]) => byteCount + stride * rows, 0)
  let decoded
  try {
    decoded = inflateSync(Buffer.concat(imageChunks), { maxOutputLength: decodedSize })
  } catch {
    throw Error('INTEGRITY')
  }
  check(decoded.length === decodedSize, 'INTEGRITY')
  let offset = 0
  for (const [stride, rows] of layout) {
    for (let row = 0; row < rows; row++, offset += stride) check(decoded[offset] <= 4, 'INVALID')
  }
  return { width, height }
}
