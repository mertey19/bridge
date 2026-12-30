import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import {
  validateOffer,
  validateFileName,
  parseWebLink,
  availablePath,
  hashBytes,
  protocol,
  validateLocalPath,
  endpoint,
} from '../crates/core/guard.mjs'
import sample from '../protocol/offer.json' with { type: 'json' }
import { TransferStore } from '../crates/core/store.mjs'
import { workspace } from './support.mjs'
import { decodeMessage } from '../crates/transport/tls.mjs'
test('version mismatch, null, malformed JSON and shared protocol fixture', () => {
  assert.throws(() => decodeMessage('{"v":2}'), /VERSION/)
  assert.throws(() => decodeMessage('null'), /VERSION/)
  assert.throws(() => decodeMessage('{x'), /INVALID/)
  assert.equal(decodeMessage(JSON.stringify(sample)).v, 1)
})
test('Windows device names, alternate streams, path traversal and bidi', () => {
  for (const fileName of [
    '',
    'NUL',
    'COM2.txt',
    'con .txt',
    'LPT¹.txt',
    '/root',
    '..',
    '../a',
    'a\\b',
    'a:zone',
    'x ',
    'x.',
    'R\u202eef',
    'C:\\Users\\file',
    '.bridge-part',
  ])
    assert.throws(() => validateFileName(fileName))
  assert.equal(validateFileName('Ölçü 📑.pdf'), sample.name)
  assert.equal(validateOffer(sample).sha, hashBytes(''))
  for (const patch of [
    { id: 'invalid' },
    { sha: '0' },
    { size: -1 },
    { size: protocol.maxFile + 1 },
  ])
    assert.throws(() => validateOffer({ ...sample, ...patch }))
})
test('URL retains queries and fragments, blocks non-web schemes and credentials', () => {
  const good = 'https://example.org/a?t=1&k=2#deney'
  assert.equal(parseWebLink(good), good)
  for (const url of [
    'file:///C:/a',
    'data:x',
    'javascript:alert(0)',
    'ftp://x',
    'bridge://foo',
    'https://a@b',
    'https:example.org',
    'https://user:pass@x',
    'http://x\\y',
    'http://x\nfoo',
    'http://%',
  ])
    assert.throws(() => parseWebLink(url))
  assert.throws(() => endpoint({ host: '8.8.8.8', port: 443, pin: hashBytes('') }))
})
test('normalization collision, junction and migration persistence', (context) => {
  const root = workspace(context)
  const target = path.join(root, 'target')
  fs.mkdirSync(target)
  fs.writeFileSync(path.join(target, 'é.pdf'), '1')
  assert.equal(path.basename(availablePath(target, 'E\u0301.pdf')), 'É (1).pdf')
  const link = path.join(root, 'link')
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => validateLocalPath(link, true))
  const initialStore = new TransferStore(root)
  initialStore.addPeer({ pin: hashBytes('a'), name: 'İzin' })
  initialStore.db.close()
  const reopenedStore = new TransferStore(root)
  assert.equal(reopenedStore.peer(hashBytes('a')).name, 'İzin')
  assert.equal(reopenedStore.one('PRAGMA user_version').user_version, 1)
  reopenedStore.db.close()
})
