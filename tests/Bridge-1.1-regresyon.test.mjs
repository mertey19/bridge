// Bridge • 30deface • Ek regresyon testleri
// Bu dosyayı deponun tests/ dizinine yerleştir. Bağımlılıklar kurulmuşken
// kökte çalıştır: node --test tests/Bridge-1.1-regresyon.test.mjs
// Geçici profiller ve yalnızca yerel geri döngü ağı kullanılır. Platformun
// normal anahtar deposu gerekir. Gerçek pano veya kişisel belge okunmaz.
// B11-03 ve 04 alıcı sözleşmesini sınar. iOS istemcisini çalıştırmaz.
// B11-05 adres güncellemesini aynı IP, farklı portla sınar.
// B11-06 uygulamanın temizleme işlevinden dönen durum verisini denetler.
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { hashBytes, validateOffer } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function fixture(t, mode = 'receive') {
  let cleanup
  const root = workspace({ after: fn => { cleanup = fn } })
  let a, b
  t.after(() => { b?.close(); a?.close(); cleanup() })
  a = await new BridgePeer(path.join(root, 'A'), 'A').open()
  b = await new BridgePeer(path.join(root, 'B'), 'B').open()
  const ap = a.keys.pin, bp = b.keys.pin
  a.addPeer(b.invite())
  b.addPeer(a.invite())
  a.permissions(bp, ['file', 'folder'])
  b.permissions(ap, ['file', 'folder'])
  const src = path.join(root, 'src'), dst = path.join(root, 'dst')
  fs.mkdirSync(src)
  fs.mkdirSync(dst)
  const run = op => manageShare(b, {pin: ap, folder: dst, mode, op})
  await manageShare(a, {pin: bp, folder: src, mode: mode === 'both' ? 'both' : 'source', op: 'select'})
  await run('select')
  const x = path.join(src, 'Ders.txt'), y = path.join(dst, 'Ders.txt')
  const sync = async () => { await run('preview'); await run('apply') }
  fs.writeFileSync(x, 'v1')
  await sync()
  assert.equal(fs.readFileSync(y, 'utf8'), 'v1')
  return {a, b, ap, bp, src, dst, x, y, run, sync}
}

test('B11-01 Yalnızca al modunda eksik dosyayı onayla geri yükle', async t => {
  const {x, y, run} = await fixture(t)
  fs.unlinkSync(y)
  const plan = await run('preview')
  assert.ok(plan.items.some(s => s.includes('Ders.txt')), JSON.stringify(plan))
  assert.equal(fs.existsSync(y), false)
  await run('apply')
  assert.equal(fs.readFileSync(y, 'utf8'), 'v1')
  assert.equal(fs.readFileSync(x, 'utf8'), 'v1')
  assert.deepEqual((await run('preview')).items, ['✓'])
})

test('B11-02 İzin kaldırılıp klasör yeniden seçilince yerel yedeği kurtar', async t => {
  const {b, ap, dst, x, y, run, sync} = await fixture(t)
  fs.writeFileSync(x, 'v2')
  await sync()
  assert.equal(fs.readFileSync(y, 'utf8'), 'v2')
  b.permissions(ap, ['file'])
  b.permissions(ap, ['file', 'folder'])
  await run('select')
  await run('undo')
  assert.equal(fs.readFileSync(y, 'utf8'), 'v2')
  const copies = fs.readdirSync(dst).filter(n => n.startsWith('Ders') && n.endsWith('.txt'))
  assert.deepEqual(copies.map(n => fs.readFileSync(path.join(dst, n), 'utf8')).sort(), ['v1','v2'])
})

test('B11-03 Alıcıda ret kalıcı, yeni kimlikli gönderi yeniden onay bekliyor', async t => {
  const {a, b, ap} = await fixture(t)
  const offer = {id: randomUUID(), kind:'file', name:'Ek.pdf', size:4, sha:hashBytes('abcd')}
  const send = id => b.call(ap, 'offer', {...offer, id})
  assert.equal((await send(offer.id)).status, 'pending')
  a.control(offer.id, 'denied')
  assert.equal((await send(offer.id)).status, 'denied')
  assert.equal((await send(randomUUID())).status, 'pending')
})

test('B11-04 Alıcıda PNG pano boyutu sınırı (20 MiB)', () => {
  const limit = 20 * 1024 * 1024
  const data = {id: randomUUID(), name:'Fotoğraf.png', kind:'clipboard', sha:hashBytes('')}
  // Teklifin boyut alanını denetler. Görüntüyü çözmez.
  assert.equal(validateOffer({...data, size:limit}).size, limit)
  assert.throws(() => validateOffer({...data, size:limit+1}), /TOO_LARGE|INVALID/)
  assert.equal(validateOffer({...data, kind:'file', size:limit+1}).size, limit+1)
})

test('B11-05 Aynı kimliğe gelen yeni, onaylı davet adresi güncelleyebilmeli',
  {timeout:30000}, async t => {
    let cleanup, a, b
    const root = workspace({after:fn => {cleanup = fn}})
    t.after(() => { b?.close(); a?.close(); cleanup() })
    const profile = path.join(root,'A')
    a = await new BridgePeer(profile,'A').open()
    b = await new BridgePeer(path.join(root,'B'),'B').open()
    const ap = a.keys.pin, bp = b.keys.pin, oldPort = a.port
    a.addPeer(b.invite())
    b.addPeer(a.invite())
    a.permissions(bp, ['file','folder'])
    b.permissions(ap, ['file','clipboard'])
    a.close()
    a = undefined
    a = await new BridgePeer(profile,'A').open()
    assert.equal(a.keys.pin, ap)
    assert.notEqual(a.port, oldPort, 'İşletim sistemi aynı portu verdi. Testi yeniden çalıştır.')
    let settled = false
    const paired = b.pair(a.invite()).then(
      () => { settled = true; return null },
      e => { settled = true; return e },
    )
    const deadline = Date.now()+8000
    while (!settled && !a.pending.size && Date.now()<deadline) await delay(25)
    if (!settled) {
      assert.equal(a.pending.size,1,'Onay isteği gelmedi')
      a.approve(a.pending.keys().next().value, true)
    }
    const error = await paired
    assert.ifError(error)
    assert.equal(b.peer(ap).port, a.port)
    assert.equal(b.state().peers.length,1)
    assert.equal(a.state().peers.length,1)
    assert.deepEqual(new Set(a.peer(bp).permissions), new Set(['file','folder']))
    assert.deepEqual(new Set(b.peer(ap).permissions), new Set(['file','clipboard']))
    await b.call(ap,'hello')
  })

test('B11-06 Pano ve bağlantı içeriği temizlenince durum güncellenmeli', async t => {
  const {a,b,ap,bp,src} = await fixture(t)
  for (const [peer,pin] of [[a,bp],[b,ap]]) {
    peer.permissions(pin,['file','folder','clipboard','link'])
  }
  const file = path.join(src,'Örnek.txt')
  fs.writeFileSync(file,'https://example.org/')
  for (const kind of ['clipboard','link']) {
    const id = await a.queue(bp,file,kind)
    await a.send(id)
    b.control(id,'accept')
    await a.send(id)
    const state = () => b.state().jobs.find(j => j.id===id)
    assert.ok(state().available)
    b.clearPrivate(b.job(id))
    assert.equal(state().status,'done')
    assert.ok(!state().available)
  }
})

test('B11-07 İçeriği farklı iki özgün dosyayı eşit sayma', async t => {
  const {a,bp,src,x,y,run} = await fixture(t,'both')
  const left = op => manageShare(a,{pin:bp,folder:src,mode:'both',op})
  async function cycle(fn) {
    const result = await fn('preview')
    await fn('apply')
    return result.items
  }
  await cycle(left)
  fs.writeFileSync(x,'A sürümü')
  fs.writeFileSync(y,'B sürümü')
  await cycle(run)
  await cycle(left)
  await cycle(run)
  const planA = (await left('preview')).items
  const planB = (await run('preview')).items
  const aa = fs.readFileSync(x,'utf8')
  const bb = fs.readFileSync(y,'utf8')
  const noChange = plan => plan.length === 1 && plan[0] === '✓'
  assert.ok(aa === bb || !noChange(planA) || !noChange(planB),
    'İki uç değişiklik yok dedi, Ders.txt içerikleri farklı: ' + JSON.stringify({aa,bb,planA,planB}))
})
