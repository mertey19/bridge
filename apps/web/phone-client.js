import { invitationKey, seal, unseal, chunkSize, maxFile } from './phone-wire.mjs'

const byId = (id) => document.getElementById(id)
const all = (selector) => document.querySelectorAll(selector)
const entry = location.hash.slice(1)
if (entry) history.replaceState(null, '', '/')
let key,
  seq,
  skew = 0,
  busy = false,
  phase = 'join',
  player,
  lastOffers,
  nextPoll
const downloads = new Map()
const messages = {
  INVALID: 'Check the file name or text and try again.',
  DENIED: 'Access is off. Check permissions on your computer.',
  OFFLINE: 'Check Wi-Fi and keep Bridge open on your PC.',
  INVITE: 'Enter the complete invitation code or scan a new QR.',
  SPACE: 'Free up space on the computer.',
  EXPIRED: 'Session ended. Show a new QR code on your computer.',
  TOO_LARGE: 'Choose a smaller file or shorten the text.',
  FOCUS: 'Bring PowerPoint to the front on your computer.',
  NO_TARGET: 'Open one slide show or start a media player on the PC.',
  BUSY: 'Finish the previous transfer or accept files on the computer.',
  UNSUPPORTED: 'This player does not support that action.',
}
function notice(text = '') {
  byId('notice').textContent = text
  byId('feedback').hidden = !text
}
function show(next) {
  phase = next
  for (const id of ['join', 'pending', 'connected']) byId(id).hidden = id !== phase
  byId('leave').hidden = phase === 'join'
  byId('network').textContent =
    phase === 'connected'
      ? '● Connected'
      : phase === 'pending'
        ? 'Waiting for approval'
        : 'Local session'
  byId('network').classList.toggle('online', phase === 'connected')
}
function releaseFiles() {
  for (const url of downloads.values()) URL.revokeObjectURL(url)
  downloads.clear()
  lastOffers = undefined
  byId('offers').replaceChildren()
}
function reset() {
  key?.fill(0)
  key = player = undefined
  releaseFiles()
  byId('draft').value = ''
  byId('digits').textContent = ''
  byId('deck').textContent = 'Keep PowerPoint in front on your PC.'
  byId('track').textContent = 'PC player'
  byId('black').textContent = 'Black out'
  byId('slide').textContent = 'Ready'
  byId('playing').textContent = 'Now playing'
  byId('volume').textContent = 'Refresh to see the current player.'
  show('join')
}
async function request(op, fields = {}, bytes) {
  const number = ++seq
  const controller = new AbortController()
  const abort = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch('/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: seal(key, { op, ...fields, seq: number, direction: 'request' }, bytes),
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    })
    if (!response.ok) throw Error('EXPIRED')
    const { meta, data } = unseal(key, new Uint8Array(await response.arrayBuffer()))
    if (meta.direction !== 'reply' || meta.seq !== number) throw Error('EXPIRED')
    skew = meta.time - Date.now()
    if (meta.error) throw Error(meta.error)
    return { ...meta, data }
  } finally {
    clearTimeout(abort)
  }
}
let polling
async function run(task, quiet = false) {
  if (!quiet && polling) await polling
  if (busy) return
  busy = true
  if (!quiet) notice()
  try {
    await task()
  } catch (error) {
    if (error.message === 'EXPIRED' || phase === 'join' || quiet) reset()
    notice(
      messages[error.message] || 'Could not reach Bridge. Check Wi-Fi and the session on your PC.',
    )
  } finally {
    busy = false
    byId('progress').hidden = true
  }
}
function join(value) {
  run(async () => {
    seq = 0
    key = invitationKey(value.toLowerCase().replace(/[\s-]/g, ''))
    byId('code').value = ''
    const result = await request('join')
    key = Uint8Array.from(result.sessionKey.match(/../g), (n) => parseInt(n, 16))
    byId('digits').textContent = result.confirmation
    show('pending')
  })
}
byId('connect').onclick = () => join(byId('code').value)
byId('leave').onclick = () =>
  run(async () => {
    try {
      await request('leave')
    } finally {
      reset()
    }
  })
for (const button of all('[data-tab]'))
  button.onclick = () => {
    for (const tab of all('[data-tab]'))
      tab.setAttribute('aria-pressed', tab === button ? 'true' : 'false')
    for (const panel of all('.tool')) panel.hidden = panel.id !== button.dataset.tab
    if (!busy) notice()
  }
function progress(name, done, total) {
  byId('progress').hidden = false
  byId('progress').value = done / (total || 1)
  notice(name + ' · ' + Math.round((done * 100) / (total || 1)) + '%')
}
async function upload(file) {
  if (file.size > maxFile) throw Error('TOO_LARGE')
  const { id } = await request('begin', { name: file.name, size: file.size })
  try {
    let offset = 0
    do {
      const data = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer())
      const result = await request('write', { id, offset }, data)
      if (result.offset !== offset + data.length) throw Error('OFFSET')
      offset = result.offset
      progress(file.name, offset, file.size)
    } while (offset < file.size)
  } catch (error) {
    try {
      await request('cancel', { id })
    } catch {
      reset()
    }
    throw error
  }
}
for (const input of [byId('photos'), byId('files')]) {
  input.onchange = () => {
    const files = Array.from(input.files)
    input.value = ''
    if (files.length)
      run(async () => {
        for (const file of files) await upload(file)
        notice('Sent. Choose Save in Bridge on your PC.')
      })
  }
}
byId('send').onclick = () =>
  run(async () => {
    const text = byId('draft').value
    if (!text.trim()) throw Error('INVALID')
    await request('text', { text })
    byId('draft').value = ''
    notice('Sent to your computer.')
  })
function item(text) {
  const row = document.createElement('div')
  row.className = 'item'
  const label = document.createElement('span')
  label.textContent = text
  row.append(label)
  byId('offers').append(row)
  return row
}
function renderOffers(files, message) {
  const snapshot = JSON.stringify([files, message])
  if (lastOffers === snapshot) return
  lastOffers = snapshot
  for (const [id, url] of downloads) {
    if (!files.some((file) => file.id === id)) {
      URL.revokeObjectURL(url)
      downloads.delete(id)
    }
  }
  byId('offers').replaceChildren()
  if (!files.length && !message) item('Files, text and links sent by your PC appear here.')
  if (message) {
    const row = item(message.text)
    row.firstChild.className = 'message'
    if (message.link && /^https?:\/\//i.test(message.link)) {
      const link = document.createElement('a')
      link.href = message.link
      link.target = '_blank'
      link.rel = 'noreferrer noopener'
      link.textContent = 'Open'
      row.append(link)
    }
    const copy = document.createElement('button')
    copy.textContent = 'Copy'
    copy.onclick = () => {
      const range = document.createRange()
      range.selectNodeContents(row.firstChild)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      notice(document.execCommand('copy') ? 'Copied.' : 'Touch and hold the selected text to copy.')
    }
    row.append(copy)
  }
  for (const { id, name, size } of files) {
    const row = item(name + ' · ' + (size / 1048576).toFixed(1) + ' MiB')
    const url = downloads.get(id)
    if (url) {
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.textContent = 'Save'
      row.append(link)
    } else {
      const button = document.createElement('button')
      button.textContent = 'Get file'
      button.onclick = () =>
        run(async () => {
          const parts = []
          for (let offset = 0; offset < size; offset += chunkSize) {
            const { data } = await request('read', { id, offset })
            if (data.length !== Math.min(chunkSize, size - offset)) throw Error('INVALID')
            parts.push(data)
            progress(name, offset + data.length, size)
          }
          downloads.set(
            id,
            URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' })),
          )
          lastOffers = undefined
          renderOffers(files, message)
          notice('Tap Save to download the file.')
        })
      row.append(button)
    }
  }
}
for (const button of all('[data-op]'))
  button.onclick = () =>
    run(async () => {
      const group = button.parentElement.dataset.group,
        operation = button.dataset.op
      const { result } = await request('remote', {
        group,
        operation,
        at: Date.now() + skew,
        player: group === 'media' && operation !== 'status' ? player : undefined,
      })
      if (group === 'presentation') {
        byId('slide').textContent = result.running ? 'Slide ' + result.slide : 'Ended'
        byId('deck').textContent = result.name
        byId('black').textContent = result.black ? 'Show slide' : 'Black out'
      } else if ('volume' in result) {
        byId('volume').textContent =
          'Volume ' + result.volume + '%' + (result.muted ? ' · Muted' : '')
      } else {
        player = result.player
        byId('playing').textContent = result.state || 'Player'
        byId('track').textContent = result.title || result.name
        byId('volume').textContent = 'Connected to PC media'
      }
    })
function poll() {
  clearTimeout(nextPoll)
  if (key && !busy && !document.hidden)
    polling = run(async () => {
      const result = await request('status')
      if (result.phase !== phase) {
        show(result.phase)
        notice()
      }
      for (const panel of all('[data-grant]')) panel.hidden = !result.grants[panel.dataset.grant]
      if (result.files) renderOffers(result.files, result.message)
      else releaseFiles()
    }, true).finally(() => {
      polling = undefined
    })
  nextPoll = setTimeout(poll, phase === 'pending' ? 900 : 2200)
}
document.addEventListener('visibilitychange', poll)
if (entry) join(entry)
poll()
