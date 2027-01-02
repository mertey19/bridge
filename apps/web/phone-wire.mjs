import nacl from 'tweetnacl'

export const chunkSize = 512 * 1024
export const maxFile = 256 * 1024 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export function invitationKey(code) {
  if (!/^[a-f0-9]{32}$/.test(code)) throw Error('INVITE')
  return nacl.hash(encoder.encode(code)).slice(0, nacl.secretbox.keyLength)
}

// Keep binary chunks out of JSON. The metadata, direction and request number are all authenticated.
export function seal(key, metadata, data = new Uint8Array()) {
  const header = encoder.encode(JSON.stringify(metadata))
  if (header.length > 16384 || data.length > chunkSize) throw Error('TOO_LARGE')
  const plain = new Uint8Array(2 + header.length + data.length)
  new DataView(plain.buffer).setUint16(0, header.length)
  plain.set(header, 2)
  plain.set(data, 2 + header.length)
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength)
  const encrypted = nacl.secretbox(plain, nonce, key)
  const packet = new Uint8Array(nonce.length + encrypted.length)
  packet.set(nonce)
  packet.set(encrypted, nonce.length)
  return packet
}

export function unseal(key, packet) {
  const split = nacl.secretbox.nonceLength
  const plain = nacl.secretbox.open(packet.subarray(split), packet.subarray(0, split), key)
  if (!plain || plain.length < 4) throw Error('DENIED')
  const length = new DataView(plain.buffer, plain.byteOffset).getUint16(0)
  if (length > 16384 || plain.length < length + 2) throw Error('INVALID')
  return {
    meta: JSON.parse(decoder.decode(plain.subarray(2, length + 2))),
    data: plain.subarray(length + 2),
  }
}
