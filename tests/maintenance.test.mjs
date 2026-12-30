import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import tls from 'node:tls'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { BridgePeer } from '../crates/transport/peer.mjs'
import { requestPeer } from '../crates/transport/tls.mjs'
import { manageShare } from '../crates/core/sync.mjs'
import { recoveryList, restoreBackup } from '../crates/core/recovery.mjs'
import { hashBytes } from '../crates/core/guard.mjs'
import { workspace } from './support.mjs'

async function setup(t, mode = 'both') {
  let clean
  const root = workspace({
    after: (f) => {
      clean = f
    },
  })
  const profiles = [0, 1].map((i) => path.join(root, 'user' + i))
  const peers = []
  const folders = [0, 1].map((i) => path.join(root, 'sync' + i))
  const files = folders.map((f) => path.join(f, 'Ders.txt'))
  t.after(() => {
    for (const p of peers) if (p && !p.closed) p.close()
    clean()
  })
  async function boot(i) {
    peers[i] = await new BridgePeer(profiles[i], 'Office').open()
  }
  for (const i of [0, 1]) {
    fs.mkdirSync(folders[i])
    await boot(i)
  }
  const pins = peers.map((p) => p.keys.pin)
  const run = (i, op, extra = {}) =>
    manageShare(peers[i], {
      pin: pins[1 - i],
      folder: folders[i],
      op,
      mode: i === 0 && mode === 'receive' ? 'source' : mode,
      ...extra,
    })
  const apply = async (i, extra) => {
    const preview = await run(i, 'preview')
    await run(i, 'apply', extra)
    return preview.items
  }
  for (const i of [0, 1]) {
    const pin = pins[1 - i]
    peers[i].addPeer(peers[1 - i].invite())
    peers[i].permissions(pin, ['file', 'folder'])
    await run(i, 'select')
  }
  fs.writeFileSync(files[0], 'v1')
  await apply(1)
  if (mode === 'both') await apply(0)
  return { root, boot, pins, peers, folders, files, run, apply }
}

test('B11-01 reject, stale source, concurrent destination and three empty passes', async (t) => {
  const { peers, files, run, apply } = await setup(t, 'receive')
  fs.unlinkSync(files[1])
  assert.deepEqual((await run(1, 'preview')).items, ['⤴ Ders.txt'])
  await run(1, 'reject')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  assert.ok(!fs.existsSync(files[1]))
  await run(1, 'preview')
  fs.writeFileSync(files[0], 'v2')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  await run(1, 'preview')
  fs.writeFileSync(files[1], 'work in progress')
  await assert.rejects(run(1, 'apply'), /CONFLICT/)
  assert.equal(fs.readFileSync(files[1], 'utf8'), 'work in progress')
  fs.unlinkSync(files[1])
  await apply(1)
  let blocks = 0
  const call = peers[1].call.bind(peers[1])
  peers[1].call = (...args) => {
    if (args[1] === 'block') blocks++
    return call(...args)
  }
  for (let n = 0; n < 3; n++) assert.deepEqual(await apply(1), ['✓'])
  assert.equal(blocks, 0)
  for (const file of files) assert.equal(fs.readFileSync(file, 'utf8'), 'v2')
})

for (const scenario of ['permission', 'folder', 'forget', 'offline']) {
  test(
    'B11-02 offline restore after ' + scenario + ' keeps original, third version and access state',
    async (t) => {
      const { root, peers, pins, folders, files, boot, run, apply } = await setup(t, 'receive')
      fs.writeFileSync(files[0], 'v2')
      await apply(1)
      const pin = pins[0]
      if (scenario === 'permission') {
        peers[1].permissions(pin, ['file'])
        peers[1].permissions(pin, ['file', 'folder'])
        await run(1, 'select')
      }
      if (scenario === 'folder') {
        const folder = path.join(root, 'other')
        fs.mkdirSync(folder)
        await run(1, 'select', { folder })
        await run(1, 'select')
      }
      if (scenario === 'forget') peers[1].forget(pin)
      if (scenario === 'offline') peers[1].permissions(pin, ['file'])
      peers[0].close()
      peers[1].close()
      await boot(1)
      const b = peers[1],
        dst = folders[1]
      b.call = () => assert.fail('No network during local recovery')
      fs.writeFileSync(path.join(dst, 'Ders (1).txt'), 'third')
      const [{ id }] = recoveryList(b)
      assert.throws(() => restoreBackup(b, { id, folder: root }))
      assert.equal(recoveryList(b).length, 1)
      restoreBackup(b, { id })
      assert.equal(fs.readFileSync(files[1], 'utf8'), 'v2')
      assert.equal(fs.readFileSync(path.join(dst, 'Ders (1).txt'), 'utf8'), 'third')
      assert.equal(fs.readFileSync(path.join(dst, 'Ders (2).txt'), 'utf8'), 'v1')
      assert.equal(recoveryList(b).length, 0)
      if (scenario === 'forget') assert.throws(() => b.peer(pin), /DENIED/)
      if (scenario === 'offline') assert.deepEqual(b.peer(pin).permissions, ['file'])
    },
  )
}

for (const first of [0, 1]) {
  test(
    'B11-07 preserve a visible conflict through restart and resolve in order ' + first,
    async (t) => {
      const { peers, pins, folders, files, boot, run, apply } = await setup(t)
      const read = () => files.map((f) => fs.readFileSync(f, 'utf8'))
      const order = [first, 1 - first]
      fs.writeFileSync(files[0], 'A')
      fs.writeFileSync(files[1], 'B')
      for (const i of order) assert.deepEqual(await apply(i), ['≠ Ders.txt'])
      const preserved = folders.map((dir) => fs.readdirSync(dir))
      for (const i of order) {
        peers[i].close()
        await boot(i)
      }
      for (const i of order) await peers[i].refreshAddress(pins[1 - i], peers[1 - i].invite())
      for (let n = 0; n < 3; n++) {
        for (const i of order) {
          assert.deepEqual(await apply(i), ['≠ Ders.txt'])
          assert.deepEqual(fs.readdirSync(folders[i]), preserved[i])
          assert.equal(
            fs.readFileSync(path.join(folders[i], 'Ders (1).txt'), 'utf8'),
            ['B', 'A'][i],
          )
        }
        assert.deepEqual(read(), ['A', 'B'])
      }
      await apply(first, { decisions: { 'Ders.txt': 'local' } })
      assert.deepEqual(read(), ['A', 'B'])
      assert.deepEqual((await run(first, 'preview')).items, ['≠ Ders.txt'])
      await apply(1 - first, { decisions: { 'Ders.txt': 'remote' } })
      const chosen = first === 0 ? 'A' : 'B'
      assert.deepEqual(read(), [chosen, chosen])
      assert.ok(recoveryList(peers[1 - first]).length)
      for (let n = 0; n < 2; n++) for (const i of order) assert.deepEqual(await apply(i), ['✓'])
      fs.writeFileSync(files[first], 'C')
      assert.deepEqual(await apply(1 - first), ['↻ Ders.txt'])
      assert.deepEqual(read(), ['C', 'C'])
      for (const i of order) assert.deepEqual(await apply(i), ['✓'])
    },
  )
}
test('B11-07 old false common hash cannot hide divergent originals', async (t) => {
  const { files, peers, run } = await setup(t)
  fs.writeFileSync(files[0], 'left')
  fs.writeFileSync(files[1], 'right')
  for (const i of [0, 1]) {
    peers[i].run(
      'UPDATE sync SET hash=? WHERE path=?',
      hashBytes(i === 0 ? 'right' : 'left'),
      'Ders.txt',
    )
    assert.deepEqual((await run(i, 'preview')).items, ['≠ Ders.txt'])
  }
})

test('B11-05 pending and refusal preserve the old endpoint before a verified update', async (t) => {
  const { peers, pins, boot, folders } = await setup(t)
  const [ap, bp] = pins
  const b = peers[1],
    port = peers[0].port
  b.autoAccept(ap, true)
  b.permissions(ap, ['file', 'folder', 'link'])
  const old = b.peer(ap)
  const job = await b.queue(ap, path.join(folders[1], 'Ders.txt'))
  const config = b.setting('syncConfig:' + ap)
  peers[0].close()
  const lock = net.createServer((socket) => socket.destroy())
  lock.listen(port, '127.0.0.1')
  await once(lock, 'listening')
  t.after(() => lock.close())
  await boot(0)
  const a = peers[0]
  assert.notEqual(a.port, port)
  for (const accept of [false, true]) {
    const invite = a.invite()
    const attempt = b.pair(invite)
    const end = Date.now() + 5000
    while (!a.pending.size && Date.now() < end) await delay(20)
    assert.equal(a.pending.size, 1)
    assert.deepEqual(b.peer(ap), old)
    a.approve(a.pending.keys().next().value, accept)
    if (accept) await attempt
    else {
      await assert.rejects(attempt, /DENIED/)
      assert.deepEqual(b.peer(ap), old)
    }
    await assert.rejects(b.pair(invite), /INVITE/)
  }
  assert.equal(b.peer(ap).port, a.port)
  assert.deepEqual(b.peer(ap).permissions, ['file', 'folder', 'link'])
  assert.deepEqual(a.peer(bp).permissions, ['file', 'folder'])
  assert.equal(b.job(job).status, 'queued')
  assert.equal(b.setting('syncConfig:' + ap), config)
  assert.equal(b.state().peers[0].auto, true)
  assert.equal(b.state().peers.length, 1)
  assert.equal(a.state().peers.length, 1)
  await assert.rejects(b.pair({ ...a.invite(), expires: 1 }), /EXPIRED/)
  assert.equal(b.peer(ap).port, a.port)
})

test('B11-05 approval never binds an existing identity to the wrong listener', async t => {
  const {peers:[a,b],pins:[,bp]}=await setup(t)
  const previous=a.peer(bp)
  const invitation=a.invite()
  const outcome=requestPeer(b.keys,invitation,'pair',{token:invitation.token,port:a.port,name:'Office'})
    .then(value=>({value}),error=>({error}))
  const end=Date.now()+5000
  while(!a.pending.size && Date.now()<end)await delay(20)
  assert.equal(a.pending.size,1)
  a.approve(a.pending.keys().next().value,true)
  const result=await outcome
  assert.match(result.error?.message||'accepted',/IDENTITY|DENIED/)
  assert.deepEqual(a.peer(bp),previous)
  await a.call(bp,'hello')
})

test('B11-05 virtual LAN address change verifies TLS, including reuse by a namesake',async t=>{
  const {peers,pins:[ap],root}=await setup(t)
  const [a,b]=peers
  const other=await new BridgePeer(path.join(root,'namesake'),'Office').open()
  peers.push(other)
  const original=tls.connect.bind(tls)
  const addresses=new Map([['192.168.50.20',a.port],['192.168.50.21',other.port]])
  // Route only the two test addresses to local TLS listeners. Both peers still validate certificates.
  t.mock.method(tls,'connect',(options,...args)=>{
    const port=addresses.get(options.host)
    if(!port)throw Error('Unexpected network route')
    return original({...options,host:'127.0.0.1',port},...args)
  })
  b.host='192.168.50.30'
  const update=host=>b.refreshAddress(ap,{host,port:47361})
  const grants=b.peer(ap).permissions
  await update('192.168.50.20')
  addresses.set('192.168.50.20',other.port)
  addresses.set('192.168.50.21',a.port)
  await assert.rejects(update('192.168.50.20'),/IDENTITY/)
  await update('192.168.50.21')
  assert.equal(b.peer(ap).host,'192.168.50.21')
  assert.deepEqual(b.peer(ap).permissions,grants)
  assert.equal(b.state().peers.length,1)
  assert.equal((await b.call(ap,'hello')).name,'Office')
})

test('B11-05 forgetting while the new invitation is pending cannot restore access', async t => {
  const {peers:[a,b],pins:[ap]}=await setup(t)
  const result=b.pair(a.invite()).then(()=>null,error=>error)
  const end=Date.now()+5000
  while(!a.pending.size && Date.now()<end)await delay(20)
  assert.equal(a.pending.size,1)
  b.forget(ap)
  a.approve(a.pending.keys().next().value,true)
  assert.match((await result)?.message||'accepted',/DENIED|OFFLINE/)
  assert.throws(()=>b.peer(ap),/DENIED/)
})
