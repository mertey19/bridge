import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { QRCodeSVG } from 'qrcode.react'
import {
  MonitorSmartphone,
  ArrowLeftRight,
  FolderSync,
  Settings2,
  Plus,
  FolderOpen,
  UploadCloud,
  ArrowUpRight,
  ArrowDownLeft,
  ShieldCheck,
  X,
  Wifi,
  Link2,
  Clipboard,
  Check,
  ChevronRight,
  FileUp,
  ScanLine,
  KeyRound,
  Monitor,
  Power,
  Languages,
  TabletSmartphone,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import protocol from '../../../protocol/v1.json'
import './app.css'

type PairedDevice = {
  pin: string
  name: string
  permissions: string[]
  seen: number
  port?: number
  auto: boolean
  changes?: number | null
  share?: { dir: string; mode: string; paused: boolean; exclude: string[]; rev: string }
}
type Transfer = {
  id: string
  dir: string
  name: string
  pin: string
  status: string
  error: string
  kind: string
  offset: number
  size: number
  speed: number
}
type DesktopState = {
  tray?: boolean
  startup?: boolean
  nextHost?: string
  discovery?: { ready: boolean; items: { label: string; host: string; port: number }[] }
  addresses: string[]
  name: string
  pin: string
  host: string
  port: number
  peers: PairedDevice[]
  pending: { name: string; pin: string; id: string }[]
  jobs: Transfer[]
  inbox: string
  last?: string
  web: boolean
  control?: { name: string; id: string; status: string }
}
type PairingInvite = { host: string; port: number; token: string; expires: number; pin: string }
type Data = Record<string, unknown>
const native = '__TAURI_INTERNALS__' in window
let session = sessionStorage.getItem('bridge') || ''
let english = localStorage.getItem('lang') === 'en'
const translate = (turkish: string, englishText: string) => (english ? englishText : turkish)
const labels: Record<string, [string, string]> = {
  file: ['Dosya', 'Files'],
  clipboard: ['Pano', 'Clipboard'],
  link: ['Bağlantı', 'Links'],
  folder: ['Klasör', 'Folders'],
  media: ['Medya', 'Media'],
  presentation: ['Sunum', 'Presentation'],
  monitor: ['İzleme', 'Monitoring'],
  input: ['Giriş kontrolü', 'Remote input'],
  pending: ['Onayını bekliyor', 'Needs approval'],
  queued: ['Sırada', 'Queued'],
  waiting: ['Alıcı bekleniyor', 'Waiting for receiver'],
  sending: ['Gönderiliyor', 'Sending'],
  receiving: ['Alınıyor', 'Receiving'],
  paused: ['Duraklatıldı', 'Paused'],
  verifying: ['Doğrulanıyor', 'Verifying'],
  publishing: ['Kaydediliyor', 'Saving'],
  done: ['Teslim edildi', 'Delivered'],
  cancelled: ['İptal edildi', 'Cancelled'],
  denied: ['Reddedildi', 'Declined'],
  failed: ['Başarısız', 'Failed'],
  DENIED: ['İzin veya kod geçersiz.', 'Permission or code rejected.'],
  INVALID: ['Girdi geçersiz.', 'Invalid input.'],
  SPACE: ['Yeterli alan yok.', 'Insufficient space.'],
  IDENTITY: ['Kimlik değişti. Yeniden eşleştir.', 'Identity changed. Pair again.'],
  UNAVAILABLE: ['Şu anda kullanılamıyor.', 'Currently unavailable.'],
  OFFLINE: ['Bağlantı kesildi. Ağı kontrol et.', 'Disconnected. Check your network.'],
  EXPIRED: ['Süre doldu. Yeni kod al.', 'Expired. Get a new code.'],
  INVITE: ['Davet geçersiz.', 'Invalid invitation.'],
  INTEGRITY: ['Dosya özeti uyuşmadı.', 'Checksum mismatch.'],
  CONFLICT: ['Durum değişti. Yeniden dene.', 'State changed. Try again.'],
  BUSY: ['Meşgul. Tekrar dene.', 'Busy. Retry.'],
  TOO_LARGE: ['Boyut sınırı aşıldı.', 'Size limit exceeded.'],
}
const statusLabel = (k: string) => (labels[k] ? translate(...labels[k]) : k)
const formatBytes = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'
async function post(path: string, body: BodyInit, headers: Record<string, string> = {}) {
  const r = await fetch(path, {
    method: 'POST',
    body,
    headers: { Authorization: 'Bearer ' + session, ...headers },
  })
  const result = await r.json()
  if (!r.ok) throw Error(result.error)
  return result
}
const callDesktop = (action: string, payload: Data = {}) =>
  native
    ? invoke<Record<string, any>>('bridge', { request: { action, ...payload } })
    : post('/api', JSON.stringify({ action, ...payload }))
function SystemMonitor({ pin }: { pin: string }) {
  const [value, record] = useState<{
    cpu: number | null
    gpu: number | null
    gpuStatus: string
    gpuSource?: string
    gpuAt?: number
    ram: number
    ramTotal: number
    disk: number
    diskTotal: number
    at: number
    source: string
  }>()
  const [stale, mark] = useState(false)
  useEffect(() => {
    let live = true,
      timer: number
    const refresh = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await callDesktop('monitor', { pin })
          if (live) {
            record(r)
            mark(false)
          }
        } else if (live) mark(true)
      } catch {
        if (live) mark(true)
      }
      if (live) timer = window.setTimeout(refresh, 1800)
    }
    refresh()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [pin])
  return (
    <div aria-live="polite">
      {stale ? (
        <p>
          {translate('Çevrimdışı veya izleme izni gerekli', 'Offline or monitoring permission required')}
        </p>
      ) : value ? (
        <>
          <p>
            CPU {value.cpu?.toFixed(1) ?? '—'}% · RAM {formatBytes(value.ram)} /{' '}
            {formatBytes(value.ramTotal)}
          </p>
          <p>
            {translate('Disk', 'Disk')} {formatBytes(value.disk)} / {formatBytes(value.diskTotal)}
          </p>
          <p>
            GPU ·{' '}
            {value.gpu === null || value.gpu === undefined
              ? value.gpuStatus === 'permission'
                ? translate('İzin gerekli', 'Permission required')
                : translate('Desteklenmiyor', 'Unsupported')
              : value.gpu.toFixed(1) + '%'}
          </p>
          {value.gpuAt && (
            <small>
              {value.gpuSource} · {new Date(value.gpuAt).toLocaleTimeString()}
            </small>
          )}
          <small>{translate('Sıcaklık desteklenmiyor', 'Temperature unsupported')}</small>
          <small>{value.source}</small>
        </>
      ) : (
        <p>{translate('Ölçülüyor…', 'Sampling…')}</p>
      )}
      {value && <small>{new Date(value.at).toLocaleTimeString()}</small>}
    </div>
  )
}
const isTerminal = (transfer: Transfer) => ['done', 'denied', 'cancelled'].includes(transfer.status)
function Logo() {
  return (
    <div className="logo">
      <img src="./bridge.svg" alt="" width="38" />
      Bridge
    </div>
  )
}
function FolderSyncPanel({
  device,
  run,
}: {
  device?: PairedDevice
  run: (operation: () => Promise<unknown>) => Promise<void>
}) {
  const current = device?.share
  const [direction, setDirection] = useState(current?.mode || 'both')
  const [folder, setFolder] = useState(current?.dir || '')
  const [exclude, setExclude] = useState(current?.exclude.join(', ') || '')
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<string[]>([])
  const [reviewed, setReviewed] = useState(false)
  const allowed = device?.permissions.includes('folder')
  const changed =
    !current ||
    direction !== current.mode ||
    folder !== current.dir ||
    exclude !== current.exclude.join(', ')
  useEffect(() => {
    setPlan([])
    setReviewed(false)
  }, [direction, folder, exclude, remove])
  const execute = (op: string) =>
    run(async () => {
      setBusy(true)
      setReviewed(false)
      try {
        const result = await callDesktop('sync', {
          op,
          folder,
          pin: device?.pin,
          mode: direction,
          exclude: exclude
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          allowRemove: remove,
        })
        setPlan(result.items)
        setReviewed(op === 'preview')
      } finally {
        setBusy(false)
      }
    })
  return (
    <>
      <h2>{device?.name || translate('Klasör eşitleme', 'Folder sync')}</h2>
      <p>
        {allowed
          ? translate(
              'Bu klasör ve alt klasörleri seçtiğin cihazla paylaşılır. Çift yönlü kullanım için iki tarafta da gelen değişiklikleri önizle ve onayla.',
              'The folder and subfolders are shared with this device. Review and approve changes on each side for two-way sync.',
            )
          : translate(
              'Cihazlar → İzinler → Klasör seçeneğini aç.',
              'Enable Devices → Permissions → Folders.',
            )}
      </p>
      <label>
        {translate('Yön', 'Direction')}
        <select value={direction} onChange={(e) => setDirection(e.target.value)}>
          <option value="both">{translate('Çift yönlü', 'Two-way')}</option>
          <option value="source">{translate('Yalnızca gönder', 'Send only')}</option>
          <option value="receive">{translate('Yalnızca al', 'Receive only')}</option>
        </select>
      </label>
      {native && (
        <button
          disabled={!allowed}
          onClick={() =>
            run(async () => {
              const { dir } = await callDesktop('folderPick')
              if (dir) setFolder(dir)
            })
          }
        >
          <FolderOpen />
          {translate('Klasör seç', 'Pick folder')}
        </button>
      )}
      <input
        placeholder={translate('Klasörün tam yolu', 'Full folder path')}
        aria-label={translate('Klasör yolu', 'Folder path')}
        value={folder}
        onChange={(e) => setFolder(e.target.value)}
      />
      <input
        aria-label={translate('Hariç tut', 'Exclusions')}
        value={exclude}
        placeholder={translate('Hariç tutulan adlar, virgülle ayır', 'Excluded names, comma separated')}
        onChange={(e) => setExclude(e.target.value)}
      />
      <label>
        <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
        {translate(
          'Kaynağında silinen ve burada değişmeyen dosyaları kurtarma alanına taşı',
          'Move unchanged files deleted at the source to recovery',
        )}
      </label>
      <div className="tools">
        {['select', 'preview', 'apply', 'undo', current?.paused ? 'resume' : 'pause'].map((op, i) => (
          <button
            key={op}
            className={i === 2 ? 'primary' : ''}
            disabled={
              busy ||
              !allowed ||
              !folder ||
              (i === 2 && !reviewed) ||
              (i > 0 && !current) ||
              (i > 0 && i < 4 && (changed || current?.paused || direction === 'source'))
            }
            onClick={() => execute(op)}
          >
            {
              [
                translate('Kaydet', 'Save'),
                translate('Önizle', 'Preview'),
                translate('Uygula', 'Apply'),
                translate('Geri al', 'Undo'),
                op === 'resume' ? translate('Sürdür', 'Resume') : translate('Duraklat', 'Pause'),
              ][i]
            }
          </button>
        ))}
      </div>
      {current && !changed && (
        <small>
          {current.paused
            ? translate('Duraklatıldı', 'Paused')
            : translate('Paylaşım etkin', 'Sharing enabled')}
        </small>
      )}
      {!changed && !!device?.changes && !reviewed && (
        <p role="status">
          {device.changes} {translate('değişiklik önizleme bekliyor.', 'changes await review.')}
        </p>
      )}
      {plan.map((r, i) => (
        <p key={i}>{r === '✓' ? translate('Değişiklik yok', 'No changes') : r}</p>
      ))}
    </>
  )
}
function App() {
  const [desktop, setDesktop] = useState<DesktopState>(),
    [tab, setTab] = useState(0),
    [pin, setSelectedPin] = useState(''),
    [mode, setMode] = useState(''),
    [error, setError] = useState(''),
    [invite, setInvite] = useState<PairingInvite>(),
    [field, setField] = useState(''),
    [code, setCode] = useState(''),
    [loggedIn, setLoggedIn] = useState(native || !!session),
    [drag, setDrag] = useState(false),
    [link, preview] = useState(''),
    [job, selectJob] = useState(''),
    [busy, setBusy] = useState(false),
    [ticket, setTicket] = useState(''),
    [confirm, setConfirmation] = useState(''),
    [dropBatch, setBatch] = useState<{ batch: number; names: string[] }>(),
    [language, setEnglish] = useState(english)
  const files = useRef<HTMLInputElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const refreshState = async () => {
    const state = (await callDesktop('state')) as DesktopState
    setDesktop(state)
    if (state.pending.length || state.control?.status === 'pending') {
      setMode('')
      setInvite(undefined)
    }
  }
  const report = (e: unknown) => setError(statusLabel(e instanceof Error ? e.message : String(e)))
  async function runAction(operation: () => Promise<unknown>) {
    try {
      setError('')
      await operation()
      if (loggedIn) await refreshState()
    } catch (e) {
      report(e)
    }
  }
  const dispatchAction = (action: string, payload: Data = {}) =>
    runAction(() => callDesktop(action, payload))
  useEffect(() => {
    if (!native) return
    const listeners = [
      listen<{ batch: number; names: string[] }>('bridge-drop', ({ payload }) => {
        setBatch(payload)
        setTab(0)
        if (!payload.names.length)
          setError(translate('En fazla 128 normal dosya seç.', 'Select up to 128 regular files.'))
      }),
      listen('bridge-send', () => {
        setTab(0)
        setMode('')
        setBatch(undefined)
        document.querySelector<HTMLButtonElement>('.drop')?.focus()
      }),
    ]
    return () => {
      for (const listener of listeners) void listener.then((stop) => stop())
    }
  }, [])
  useEffect(() => {
    if (!loggedIn) return
    const refresh = () =>
      refreshState().catch((e) => {
        if (!native && e.message === 'DENIED') {
          sessionStorage.clear()
          setLoggedIn(false)
        }
        report(e)
      })
    refresh()
    const timer = setInterval(refresh, 1200)
    return () => clearInterval(timer)
  }, [loggedIn])
  useEffect(() => {
    document.documentElement.lang = language ? 'en' : 'tr'
  }, [language])
  useEffect(() => {
    if (mode) {
      modal.current?.showModal()
    } else modal.current?.close()
  }, [mode])
  function dialog(m: string) {
    setField('')
    setInvite(undefined)
    setError('')
    setMode(m)
  }
  const switchLang = () => {
    english = !english
    setEnglish(english)
    localStorage.setItem('lang', english ? 'en' : 'tr')
  }
  const alert = error && (
    <p role="alert">
      {error}{' '}
      <button onClick={() => setError('')} aria-label={translate('Kapat', 'Close')}>
        <X />
      </button>
    </p>
  )
  if (!loggedIn)
    return (
      <div className="center">
        <form
          className="login"
          onSubmit={(e) => {
            e.preventDefault()
            runAction(async () => {
              session = (await post('/login', JSON.stringify({ code }))).key
              sessionStorage.setItem('bridge', session)
              setCode('')
              setLoggedIn(true)
            })
          }}
        >
          <Logo />
          <KeyRound className="hero" />
          <h1>{translate('Masaüstünü aç', 'Unlock desktop')}</h1>
          <p>
            {translate(
              'Bridge’i başlattığın terminaldeki tek kullanımlık kodu gir.',
              'Enter the single-use code shown in your Bridge terminal.',
            )}
          </p>
          <input
            type="password"
            required
            autoFocus
            aria-label={translate('Yerel kod', 'Local code')}
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button className="primary">
            {translate('Devam et', 'Continue')}
            <ChevronRight />
          </button>
          <button type="button" onClick={switchLang}>
            <Languages />
            {translate('English', 'Türkçe')}
          </button>
          {alert}
        </form>
      </div>
    )
  if (!desktop) return <div className="center">{alert || translate('Bağlanıyor…', 'Connecting…')}</div>
  const device =
    desktop.peers.find((deviceInfo) => deviceInfo.pin === (pin || desktop.last)) || desktop.peers[0]
  const targetPin = device?.pin
  const online = (deviceInfo: PairedDevice) => Date.now() - deviceInfo.seen < 10500
  const local = desktop.host === '127.0.0.1'
  const sections = [
    translate('Cihazlar', 'Devices'),
    translate('Aktarımlar', 'Transfers'),
    translate('Eşitleme', 'Sync'),
    translate('Ayarlar', 'Settings'),
  ]
  const icons = [MonitorSmartphone, ArrowLeftRight, FolderSync, Settings2]
  const hasPermission = (kind: string) => device?.permissions.includes(kind)
  const send = async (list: File[], kind = 'file') =>
    runAction(async () => {
      if (!targetPin || !hasPermission(kind)) throw Error('DENIED')
      setBusy(true)
      try {
        for (const f of list)
          if (native) await callDesktop('text', { pin: targetPin, kind, text: await f.text() })
          else
            await post('/upload', f, {
              'X-Peer': targetPin,
              'X-Kind': kind,
              'X-Name': encodeURIComponent(f.name),
            })
        dialog('')
      } finally {
        setBusy(false)
      }
    })
  const pick = () => (native ? dispatchAction('pick', { pin: targetPin }) : files.current?.click())
  const controlTransfer = (transfer: Transfer, operation: string) =>
    dispatchAction('transfer', { id: transfer.id, operation })
  const rows = (jobs: Transfer[]) =>
    jobs.length ? (
      jobs.map((transfer) => (
        <div key={transfer.id} className="row">
          <span className="badge">{transfer.dir === 'in' ? <ArrowDownLeft /> : <ArrowUpRight />}</span>
          <div className="grow">
            <strong>{transfer.name}</strong>
            <small>
              {desktop.peers.find((deviceInfo) => deviceInfo.pin === transfer.pin)?.name || '—'} ·{' '}
              {statusLabel(transfer.status)} · {formatBytes(transfer.size)}{' '}
              {transfer.error && statusLabel(transfer.error)}
            </small>
            {!isTerminal(transfer) && transfer.size > 0 && (
              <>
                <progress max={transfer.size} value={transfer.offset} />
                <small>
                  {formatBytes(transfer.offset)}{' '}
                  {transfer.speed > 0 &&
                    ' · ' +
                      formatBytes(transfer.speed) +
                      '/s · ' +
                      Math.ceil((transfer.size - transfer.offset) / transfer.speed) +
                      ' s'}
                </small>
              </>
            )}
          </div>
          {transfer.status === 'pending' ? (
            <>
              <button className="primary" onClick={() => controlTransfer(transfer, 'accept')}>
                {translate('Kabul et', 'Accept')}
              </button>
              <button onClick={() => controlTransfer(transfer, 'denied')}>
                {translate('Reddet', 'Decline')}
              </button>
            </>
          ) : (
            !isTerminal(transfer) && (
              <>
                {['queued', 'sending', 'receiving', 'waiting'].includes(transfer.status) && (
                  <button onClick={() => controlTransfer(transfer, 'pause')}>
                    {translate('Duraklat', 'Pause')}
                  </button>
                )}
                {['paused', 'failed'].includes(transfer.status) && (
                  <button onClick={() => controlTransfer(transfer, 'resume')}>
                    {translate('Sürdür', 'Resume')}
                  </button>
                )}
                <button onClick={() => controlTransfer(transfer, 'cancelled')}>
                  {translate('İptal', 'Cancel')}
                </button>
              </>
            )
          )}
          {transfer.status === 'done' && transfer.dir === 'in' && transfer.kind === 'link' && (
            <button
              onClick={() =>
                runAction(async () => {
                  preview((await callDesktop('preview', { id: transfer.id })).url)
                  selectJob(transfer.id)
                  dialog('preview')
                })
              }
            >
              {translate('İncele', 'Review')}
            </button>
          )}
          {transfer.status === 'done' && transfer.dir === 'in' && transfer.kind === 'clipboard' && (
            <button onClick={() => dispatchAction('copy', { id: transfer.id })}>
              {translate('Panoya kopyala', 'Copy to clipboard')}
            </button>
          )}
          {desktop.web &&
            transfer.status === 'done' &&
            transfer.dir === 'in' &&
            transfer.kind === 'file' && (
              <button onClick={() => issue('download', transfer.id)}>Web</button>
            )}
        </div>
      ))
    ) : (
      <div className="empty">{translate('Henüz aktarım yok.', 'No transfers yet.')}</div>
    )
  const issue = (scope: string, id?: string) =>
    runAction(async () => {
      const r = await callDesktop('web', { scope, id })
      setTicket(r.origin + ' · ' + r.ticket)
      setTab(3)
    })
  const hostInfo = (
    <div className="host">
      <Wifi />
      <div>
        <b>
          {local
            ? translate('Yalnızca bu bilgisayar', 'This computer only')
            : translate('Yerel ağ', 'Local network')}
        </b>
        <small>
          {desktop.host}:{desktop.port}
        </small>
      </div>
    </div>
  )
  const addDeviceButton = (
    <button className="primary" onClick={() => dialog('pair')}>
      <Plus />
      {device
        ? translate('Cihaz ekle', 'Add device')
        : translate('İlk cihazını bağla', 'Connect your first device')}
    </button>
  )
  return (
    <div className="layout">
      <aside>
        <Logo />
        <nav>
          {sections.map((n, i) => {
            const Icon = icons[i]
            return (
              <button key={i} aria-current={tab === i ? 'page' : undefined} onClick={() => setTab(i)}>
                <Icon />
                {n}
              </button>
            )
          })}
        </nav>
        {hostInfo}
      </aside>
      <main>
        <header>
          <div>
            <small>
              <Monitor />
              {desktop.name}
            </small>
            <h1>{sections[tab]}</h1>
          </div>
          {tab === 0 && device && addDeviceButton}
          {tab === 1 && (
            <button onClick={() => dispatchAction('openFolder')}>
              <FolderOpen />
              {translate('Gelenler', 'Inbox')}
            </button>
          )}
        </header>
        {!mode && alert}
        {desktop.pending.map((p) => (
          <section key={p.id}>
            <h2>
              {translate('Eşleştirme isteği', 'Pairing request')} · {p.name}
            </h2>
            <code>{p.pin}</code>
            <p>
              {translate(
                'Parmak izini karşılaştır. Onay, dosya isteme izni verir.',
                'Compare fingerprints. Accepting allows file requests.',
              )}
            </p>
            <button
              className="primary"
              onClick={() => {
                dialog('')
                dispatchAction('approve', { id: p.id, accept: true })
              }}
            >
              {translate('Onayla', 'Approve')}
            </button>
            <button onClick={() => dispatchAction('approve', { id: p.id, accept: false })}>
              {translate('Reddet', 'Decline')}
            </button>
          </section>
        ))}
        {desktop.control && (
          <section>
            {desktop.control.name} · {translate('Giriş kontrolü', 'Remote input')}{' '}
            {desktop.control.status === 'pending' && (
              <button
                onClick={() => dispatchAction('control', { id: desktop.control?.id, accept: true })}
              >
                {translate('İzin ver', 'Allow')}
              </button>
            )}
            <button className="danger" onClick={() => dispatchAction('stop')}>
              {translate('Kontrolü durdur', 'Stop control')}
            </button>
          </section>
        )}
        {tab === 0 &&
          (!device ? (
            <div className="intro">
              <div className="art">
                <Monitor />
                <span>•••</span>
                <TabletSmartphone />
              </div>
              <h2>{translate('Cihazlarını birbirine bağla', 'Connect your devices')}</h2>
              <p>
                {translate(
                  'Fotoğraf, dosya ve bağlantılarını aynı ağdaki cihazların arasında paylaş.',
                  'Share photos, files and links with devices on your network.',
                )}
              </p>
              {addDeviceButton}
              {local && (
                <button onClick={() => setTab(3)}>
                  {translate('Yerel ağı yapılandır', 'Set up local network')}
                  <ChevronRight />
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="row">
                <span className="badge">
                  <MonitorSmartphone />
                </span>
                <div className="grow">
                  <select
                    aria-label={translate('Hedef', 'Target')}
                    value={targetPin}
                    onChange={(e) => setSelectedPin(e.target.value)}
                  >
                    {desktop.peers.map((p) => (
                      <option key={p.pin} value={p.pin}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <small>
                    {online(device)
                      ? translate('Bağlı', 'Connected')
                      : translate('Çevrimdışı', 'Offline')}{' '}
                    · {device.permissions.map(statusLabel).join(', ') || '—'}
                  </small>
                </div>
                <button
                  onClick={() => {
                    setConfirmation('')
                    dialog('permissions')
                  }}
                >
                  <ShieldCheck />
                  {translate('İzinler', 'Permissions')}
                </button>
              </div>
              {native && dropBatch && dropBatch.names.length > 0 && (
                <section>
                  <strong>{dropBatch.names.join(', ')}</strong>
                  <p>
                    {translate('Hedef', 'Destination')} · {device.name}
                  </p>
                  <button
                    className="primary"
                    disabled={!hasPermission('file') || busy}
                    onClick={() =>
                      runAction(async () => {
                        setBusy(true)
                        try {
                          await callDesktop('dropped', { pin: targetPin, batch: dropBatch.batch })
                        } finally {
                          setBusy(false)
                          setBatch(undefined)
                        }
                      })
                    }
                  >
                    {translate('Gönder', 'Send')}
                  </button>
                  <button onClick={() => setBatch(undefined)}>{translate('İptal', 'Cancel')}</button>
                </section>
              )}
              <input
                type="file"
                multiple
                ref={files}
                hidden
                onChange={(e) => {
                  send(Array.from(e.target.files || []))
                  e.target.value = ''
                }}
              />
              <button
                className={'drop ' + (drag ? 'drag' : '')}
                onClick={pick}
                disabled={busy || !hasPermission('file')}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDrag(true)
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDrag(false)
                  if (native) pick()
                  else send(Array.from(e.dataTransfer.files))
                }}
              >
                <UploadCloud />
                <strong>
                  {busy
                    ? translate('Hazırlanıyor…', 'Preparing…')
                    : translate('Dosyaları buraya bırak', 'Drop files here')}
                </strong>
                <span>
                  {hasPermission('file')
                    ? translate('veya dosya seç', 'or choose files')
                    : translate('Dosya izni gerekli', 'File permission required')}
                </span>
              </button>
              {(!hasPermission('clipboard') || !hasPermission('link')) && (
                <small>
                  {translate(
                    'Pano ve bağlantı için cihaz izinlerini kontrol et.',
                    'Check device permissions for clipboard and links.',
                  )}
                </small>
              )}
              <div className="tools">
                <button disabled={!hasPermission('clipboard')} onClick={() => dialog('clipboard')}>
                  <Clipboard />
                  {translate('Panoya gönder', 'Send to clipboard')}
                </button>
                <button disabled={!hasPermission('link')} onClick={() => dialog('link')}>
                  <Link2 />
                  {translate('Bağlantı gönder', 'Send link')}
                </button>
                <button onClick={() => dispatchAction('openFolder')}>
                  <FolderOpen />
                  {translate('Gelenler', 'Inbox')}
                </button>
              </div>
            </>
          ))}
        {tab < 2 && (device || tab === 1) && (
          <>
            <div className="bar">
              <h2>
                {tab === 0
                  ? translate('Son aktarımlar', 'Recent transfers')
                  : translate('Tüm işlemler', 'Activity')}
              </h2>
              {tab === 0 && (
                <button onClick={() => setTab(1)}>
                  {translate('Tümü', 'View all')}
                  <ChevronRight />
                </button>
              )}
            </div>
            {rows(
              tab === 0
                ? desktop.jobs.filter((transfer, i) => i < 5 || transfer.status === 'pending')
                : desktop.jobs,
            )}
          </>
        )}
        {tab === 2 && (
          <FolderSyncPanel
            key={(targetPin || '') + (device?.share?.rev || '')}
            device={device}
            run={runAction}
          />
        )}
        {tab === 3 && (
          <>
            <h2>{translate('Bu bilgisayar', 'This computer')}</h2>
            {hostInfo}
            {native ? (
              <>
                <p>
                  {translate(
                    'Ağ seçimi tam çıkıştan sonra yeniden açılışta uygulanır.',
                    'The selected interface is used after quitting and reopening Bridge.',
                  )}
                </p>
                <select
                  aria-label={translate('Yerel ağ adresi', 'Network interface')}
                  value={desktop.nextHost}
                  onChange={(e) => dispatchAction('bind', { host: e.target.value })}
                >
                  {desktop.addresses.map((host) => (
                    <option key={host} value={host}>
                      {host === '127.0.0.1'
                        ? translate('Yalnızca bu bilgisayar', 'This computer only')
                        : host}
                    </option>
                  ))}
                </select>
                {desktop.nextHost !== desktop.host && (
                  <small>
                    {translate('Yeniden başlatma bekleniyor', 'Pending restart')} · {desktop.nextHost}
                  </small>
                )}
              </>
            ) : (
              <>
                <p>
                  {translate(
                    'Yerel ağda başlatmak için Bridge’i kapat ve seçtiğin ağ adresiyle çalıştır.',
                    'Quit Bridge and relaunch on your chosen network address.',
                  )}
                </p>
                {desktop.addresses
                  .filter((a) => a !== '127.0.0.1')
                  .map((a) => (
                    <code key={a}>npm start -- {a}</code>
                  ))}
              </>
            )}
            <h3>{translate('Alınan dosyalar', 'Received files')}</h3>
            <code>{desktop.inbox}</code>
            <h3>{translate('Sertifika parmak izi', 'Certificate fingerprint')}</h3>
            <code>{desktop.pin}</code>
            <button onClick={switchLang}>
              <Languages />
              {translate('English', 'Türkçe')}
            </button>
            {native && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.tray}
                    onChange={(e) => dispatchAction('tray', { value: e.target.checked })}
                  />
                  {translate('Tepsiye küçült', 'Minimize to tray')}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.startup}
                    onChange={(e) => dispatchAction('startup', { value: e.target.checked })}
                  />
                  {translate('Oturum açıldığında başlat', 'Launch on login')}
                </label>
              </>
            )}
            <h3>Web · {translate('Kestirmeler', 'Shortcuts')}</h3>
            {desktop.web ? (
              <>
                <button onClick={() => issue('upload')}>Web</button>
                <button onClick={() => issue('shortcut')}>{translate('Kestirme', 'Shortcut')}</button>
                <button
                  onClick={() => {
                    setTicket('')
                    dispatchAction('webStop')
                  }}
                >
                  {translate('İptal', 'Revoke')}
                </button>
                <code>{ticket}</code>
              </>
            ) : (
              <p>
                {translate(
                  'Güvenilir HTTPS kurulumu gerekli. Yerel istemciyi kullanabilirsin.',
                  'Trusted HTTPS required. You can use the native client.',
                )}
              </p>
            )}
            <button
              className="danger"
              onClick={() =>
                runAction(async () => {
                  await callDesktop('exit')
                  sessionStorage.clear()
                  location.replace('about:blank')
                })
              }
            >
              <Power />
              {translate('Tam çıkış', 'Quit')}
            </button>
          </>
        )}
      </main>
      <dialog ref={modal} onCancel={() => dialog('')}>
        <div className="bar">
          <h2>
            {mode === 'pair'
              ? translate('Cihaz bağla', 'Connect device')
              : mode === 'permissions'
                ? device?.name
                : statusLabel(mode === 'preview' ? 'link' : mode)}
          </h2>
          <button onClick={() => dialog('')} aria-label={translate('Kapat', 'Close')}>
            <X />
          </button>
        </div>
        {alert}
        {mode === 'pair' && (
          <>
            {local && (
              <p>
                {translate(
                  'Yalnızca yerel test. Telefon için Ayarlar’dan ağ adresini seç.',
                  'Local test only. Choose a LAN address in Settings for phones.',
                )}
              </p>
            )}
            {invite && invite.expires > Date.now() ? (
              <>
                <div className="qr">
                  <QRCodeSVG value={JSON.stringify(invite)} size={210} marginSize={3} />
                </div>
                <small>
                  {translate('Kalan süre', 'Time left')} ·{' '}
                  {Math.ceil((invite.expires - Date.now()) / 1000)} s
                </small>
                <textarea
                  aria-label={translate('Davet', 'Invitation')}
                  readOnly
                  value={JSON.stringify(invite)}
                  onFocus={(e) => e.target.select()}
                />
              </>
            ) : (
              <button
                className="primary"
                onClick={() => runAction(async () => setInvite((await callDesktop('invite')).invite))}
              >
                <ScanLine />
                {translate('QR kodu oluştur', 'Create QR code')}
              </button>
            )}
            {desktop.discovery && (
              <>
                <h3>Bonjour</h3>
                {!desktop.discovery.ready && (
                  <p>
                    {translate(
                      'Keşif kapalı. QR veya elle bağlan.',
                      'Discovery unavailable. Use QR or manual pairing.',
                    )}
                  </p>
                )}
                {desktop.discovery.items.map((deviceInfo) => (
                  <small key={deviceInfo.label}>
                    {deviceInfo.label} · {deviceInfo.host}:{deviceInfo.port}
                  </small>
                ))}
              </>
            )}
            <h3>{translate('Elle bağlan', 'Connect manually')}</h3>
            <textarea
              placeholder={translate(
                'Diğer cihazdaki daveti yapıştır',
                'Paste the invitation from the other device',
              )}
              value={field}
              onChange={(e) => setField(e.target.value)}
            />
            <button
              disabled={!field || busy}
              onClick={() =>
                runAction(async () => {
                  setBusy(true)
                  try {
                    let inv
                    try {
                      inv = JSON.parse(field)
                    } catch {
                      throw Error('INVALID')
                    }
                    setSelectedPin((await callDesktop('pair', { invite: inv })).pin)
                    dialog('')
                  } finally {
                    setBusy(false)
                  }
                })
              }
            >
              {busy
                ? translate('Onay bekleniyor', 'Waiting for approval')
                : translate('Bağlan', 'Connect')}
            </button>
          </>
        )}
        {mode === 'permissions' && device && (
          <>
            <code>{targetPin}</code>
            {hasPermission('file') && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={device.auto}
                    onChange={(e) =>
                      dispatchAction('autoAccept', { pin: targetPin, enabled: e.target.checked })
                    }
                  />
                  {translate(
                    'Bu cihazın dosyalarını otomatik kabul et',
                    'Automatically accept files from this device',
                  )}
                </label>
                <small>{desktop.inbox}</small>
              </>
            )}
            {protocol.permissions.map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={hasPermission(k)}
                  onChange={(e) =>
                    dispatchAction('permissions', {
                      pin: targetPin,
                      list: e.target.checked
                        ? [...device.permissions, k]
                        : device.permissions.filter((x) => x !== k),
                    })
                  }
                />
                {statusLabel(k)}
              </label>
            ))}
            {hasPermission('monitor') && device.port && <SystemMonitor pin={targetPin} />}
            <button
              className="danger"
              onClick={() =>
                confirm === targetPin
                  ? runAction(async () => {
                      await callDesktop('forget', { pin: targetPin })
                      dialog('')
                    })
                  : setConfirmation(targetPin)
              }
            >
              {confirm === targetPin
                ? translate('Erişimi şimdi kaldır', 'Revoke access now')
                : translate('Cihazı unut', 'Forget device')}
            </button>
          </>
        )}
        {['clipboard', 'link'].includes(mode) && (
          <>
            <textarea
              autoFocus
              aria-label={statusLabel(mode)}
              value={field}
              onChange={(e) => setField(e.target.value)}
            />
            <button
              className="primary"
              disabled={!field || busy}
              onClick={() => send([new File([field], mode + '.txt')], mode)}
            >
              <FileUp />
              {translate('Gönder', 'Send')}
            </button>
          </>
        )}
        {mode === 'preview' && link && (
          <>
            <h3>{new URL(link).hostname}</h3>
            <code>{link}</code>
            {link.startsWith('http:') && <p>HTTP · {translate('Şifrelenmemiş', 'Unencrypted')}</p>}
            <button
              onClick={() => {
                dispatchAction('openLink', { id: job })
                dialog('')
              }}
            >
              {translate('Aç', 'Open')}
            </button>
            <button
              onClick={() => {
                dispatchAction('copy', { id: job })
                dialog('')
              }}
            >
              {translate('Kopyala', 'Copy')}
            </button>
          </>
        )}
      </dialog>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
