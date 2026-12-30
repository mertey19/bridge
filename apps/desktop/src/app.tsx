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
  Search,
  Presentation,
  PlayCircle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Moon,
  Square,
  Play,
  FileText,
  FileImage,
  LockKeyhole,
  Inbox,
  Clock3,
  CheckCircle2,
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
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import turkish from './tr.json'
import protocol from '../../../protocol/v1.json'
import { BridgeLines, PairArtwork, FolderArtwork } from './artwork'
import { RecoveryPanel } from './recovery'
import './app.css'

type PairedDevice = {
  pin: string
  name: string
  permissions: string[]
  remoteGrants: string[]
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
  relative?: string
  content?: string
  available: number
  touched: number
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
let english = localStorage.getItem('lang') !== 'tr'
type Message = keyof typeof turkish
const translate = (message: Message) => (english ? message : turkish[message])
const labels: Record<string, Message> = {
  copied: 'Copied to clipboard',
  saved: 'Saved to inbox',
  used: 'Used',
  expired: 'Expired',
  declined: 'Declined',
  revoked: 'Permission revoked',
  playback: 'Remote',
  FOCUS: 'Bring the slide show to the foreground. Command rejected.',
  NO_TARGET: 'No active presentation or player found.',
  UNSUPPORTED: 'This action is not supported on the target.',
  file: 'Files',
  clipboard: 'Clipboard',
  link: 'Links',
  folder: 'Folders',
  media: 'Media',
  presentation: 'Presentation',
  monitor: 'Monitoring',
  input: 'Remote input',
  pending: 'Needs approval',
  queued: 'Queued',
  waiting: 'Waiting for receiver',
  sending: 'Sending',
  receiving: 'Receiving',
  paused: 'Paused',
  verifying: 'Verifying',
  publishing: 'Saving',
  done: 'Delivered',
  cancelled: 'Cancelled',
  denied: 'Declined',
  failed: 'Failed',
  DENIED: 'Permission or code rejected.',
  INVALID: 'Invalid input.',
  SPACE: 'Insufficient space.',
  IDENTITY: 'Identity changed. Pair again.',
  UNAVAILABLE: 'Currently unavailable.',
  OFFLINE: 'Disconnected. Check your network.',
  EXPIRED: 'Expired. Get a new code.',
  INVITE: 'Invalid invitation.',
  INTEGRITY: 'Checksum mismatch.',
  CONFLICT: 'State changed. Try again.',
  BUSY: 'Busy. Retry.',
  TOO_LARGE: 'Size limit exceeded. Select up to 256 files per folder.',
}
const statusLabel = (k: string) => (labels[k] ? translate(labels[k]) : k)
const formatBytes = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? (n / 1024).toFixed(1) + ' KiB'
      : (n / 1048576).toFixed(1) + ' MiB'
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
function RemotePanel({ device }: { device: PairedDevice }) {
  const modes = ['presentation', 'media'].filter((mode) => device.remoteGrants.includes(mode))
  const [selection, setSelection] = useState(modes[0])
  const group = modes.includes(selection) ? selection : modes[0]
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [feedback, setFeedback] = useState<Record<string, any>>({})
  if (!group) return <p>{translate('Allow presentations or media on the other device.')}</p>
  const result = feedback[group] || {}
  const invokeAction = async (op: string) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const player =
        group === 'media' && ['toggle', 'next', 'previous', 'forward', 'rewind'].includes(op)
          ? result.player
          : undefined
      const reply = await callDesktop('playback', { group, op, player, pin: device.pin })
      setFeedback((previous) => ({
        ...previous,
        [group]: reply.volume === undefined ? reply : { ...previous[group], ...reply },
      }))
    } catch (error) {
      setFeedback((previous) => ({ ...previous, [group]: {} }))
      setNotice(statusLabel(error instanceof Error ? error.message : String(error)))
    } finally {
      setBusy(false)
    }
  }
  function action(op: string, caption: string, icon?: React.ReactNode) {
    const ability: Record<string, string> = {
      next: 'canNext',
      previous: 'canPrevious',
      toggle: 'canToggle',
    }
    const unsupported = group === 'media' && result[ability[op]] === false
    return (
      <button
        key={op}
        title={unsupported ? statusLabel('UNSUPPORTED') : undefined}
        disabled={busy || unsupported}
        onClick={() => invokeAction(op)}
      >
        {icon}
        {caption}
      </button>
    )
  }
  return (
    <div className="remote">
      <div className="modes">
        {modes.map((mode) => (
          <button
            key={mode}
            disabled={busy}
            aria-pressed={mode === group}
            onClick={() => {
              setSelection(mode)
              setNotice('')
            }}
          >
            {mode === 'presentation' ? <Presentation /> : <PlayCircle />}
            {statusLabel(mode)}
          </button>
        ))}
      </div>
      <div className="now" aria-live="polite">
        <small>{device.name}</small>
        <strong>{result.title || result.name || statusLabel(group)}</strong>
        {result.slide > 0 && (
          <span>
            {translate('Slide')} {result.slide}
          </span>
        )}
        {result.running === false && <span>{translate('Slide show ended')}</span>}
        {result.state && <span>{result.state}</span>}
        {typeof result.volume === 'number' && (
          <span>
            {translate('Volume')} {result.volume}% {result.muted ? translate('· Muted') : ''}
          </span>
        )}
        {busy && <span>{translate('Waiting for response…')}</span>}
      </div>
      {notice && <p role="alert">{notice}</p>}
      <div className="remote-keys">
        {action('previous', translate('Previous'), <SkipBack />)}
        {action('next', translate('Next'), <SkipForward />)}
        {group === 'presentation' ? (
          <>
            {action('start', translate('Start'), <Play />)}
            {action('exit', translate('Exit'), <Square />)}
            {action(
              'black',
              result.black ? translate('Show slide') : translate('Black out'),
              <Moon />,
            )}
          </>
        ) : (
          <>
            {action('toggle', translate('Play / pause'), <PlayCircle />)}
            {action('volume', translate('Volume level'), <Volume2 />)}
            {action('quieter', translate('Quieter'))}
            {action('louder', translate('Louder'))}
            {action('mute', result.muted ? translate('Unmute') : translate('Mute'), <VolumeX />)}
            {result.canSeek && (
              <>
                {action('rewind', '−10 s')}
                {action('forward', '+10 s')}
              </>
            )}
          </>
        )}
        {action('status', translate('Refresh'))}
      </div>
    </div>
  )
}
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
            if (!Number.isFinite(r.at) || Math.abs(Date.now() - r.at) > 15000) mark(true)
            else {
              record(r)
              mark(false)
            }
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
        <p>{translate('Offline or monitoring permission required')}</p>
      ) : value ? (
        <>
          <p>
            CPU {value.cpu?.toFixed(1) ?? '—'}% · RAM {formatBytes(value.ram)} /{' '}
            {formatBytes(value.ramTotal)}
          </p>
          <p>
            {translate('Disk')} {formatBytes(value.disk)} / {formatBytes(value.diskTotal)}
          </p>
          <p>
            GPU ·{' '}
            {value.gpu === null || value.gpu === undefined
              ? value.gpuStatus === 'permission'
                ? translate('Permission required')
                : translate('Unsupported')
              : value.gpu.toFixed(1) + '%'}
          </p>
          {value.gpuAt && (
            <small>
              {value.gpuSource} ·{' '}
              {new Date(value.gpuAt).toLocaleTimeString(english ? 'en-GB' : 'tr-TR')}
            </small>
          )}
          <small>{translate('Temperature unsupported')}</small>
          <small>{value.source}</small>
        </>
      ) : (
        <p>{translate('Sampling…')}</p>
      )}
      {value && <small>{new Date(value.at).toLocaleTimeString(english ? 'en-GB' : 'tr-TR')}</small>}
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
  const [restoreMissing, setRestoreMissing] = useState(false)
  const [decisions, setDecisions] = useState<Record<string, string>>({})
  const names: Record<string, string> = {
    '+': translate('Add'),
    '↻': translate('Replace'),
    '≠': translate('Conflict · Versions differ'),
    '↑': translate('Awaiting review on the other device'),
    '−': translate('Deleted · Move to recovery'),
    '⤴': translate('Missing · Restore'),
    '?': translate('Missing · Review'),
    '✓': translate('Complete'),
    '↶': translate('Recovery'),
  }
  const allowed = device?.permissions.includes('folder')
  const changed =
    !current ||
    direction !== current.mode ||
    folder !== current.dir ||
    exclude !== current.exclude.join(', ')
  useEffect(() => {
    setPlan([])
    setReviewed(false)
    setDecisions({})
  }, [direction, folder, exclude, remove, current?.paused, allowed])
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
          restoreMissing,
          decisions: op === 'apply' ? decisions : {},
        })
        setDecisions({})
        if (op === 'preview') setRestoreMissing(false)
        setPlan(result.items)
        setReviewed(op === 'preview')
      } finally {
        setBusy(false)
      }
    })
  return (
    <>
      <h2>{device?.name || translate('Folder sync')}</h2>
      <p>
        {allowed
          ? translate(
              'The folder and subfolders are shared with this device. Review and approve changes on each side for two-way sync.',
            )
          : translate('Enable Devices → Permissions → Folders.')}
      </p>
      <label>
        {translate('Direction')}
        <select value={direction} onChange={(e) => setDirection(e.target.value)}>
          <option value="both">{translate('Two-way')}</option>
          <option value="source">{translate('Send only')}</option>
          <option value="receive">{translate('Receive only')}</option>
        </select>
      </label>
      <h3>{translate('Shared folder')}</h3>
      <div className="folder-input">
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
            {translate('Pick folder')}
          </button>
        )}
        <input
          placeholder={translate('Full folder path')}
          aria-label={translate('Folder path')}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
        />
      </div>
      <input
        aria-label={translate('Exclusions')}
        value={exclude}
        placeholder={translate('Excluded names, comma separated')}
        onChange={(e) => setExclude(e.target.value)}
      />
      <label>
        <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
        {translate('Move unchanged files deleted at the source to recovery')}
      </label>
      <div className="tools">
        {['select', 'preview', 'apply', 'undo', current?.paused ? 'resume' : 'pause'].map(
          (op, i) => (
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
                  translate('Save'),
                  translate('Preview'),
                  translate('Apply'),
                  translate('Undo'),
                  op === 'resume' ? translate('Resume') : translate('Pause'),
                ][i]
              }
            </button>
          ),
        )}
        {reviewed && (
          <button disabled={busy} onClick={() => execute('reject')}>
            {translate('Reject plan')}
          </button>
        )}
      </div>
      {current && !changed && (
        <small>{current.paused ? translate('Paused') : translate('Sharing enabled')}</small>
      )}
      {!changed && !!device?.changes && !reviewed && (
        <p role="status">
          {device.changes} {translate('changes await review.')}
        </p>
      )}
      {reviewed && plan.some((r) => r.startsWith('? ')) && (
        <label>
          <input
            type="checkbox"
            checked={restoreMissing}
            onChange={(e) => setRestoreMissing(e.target.checked)}
          />
          {translate('Restore missing files. Leave unchecked to skip them.')}
        </label>
      )}
      <div className="review-list">
        {plan.map((r, i) => (
          <p key={i}>
            {r !== '✓' && names[r[0]] && <b>{names[r[0]]}</b>}
            <span>{r === '✓' ? translate('No changes') : r}</span>
            {reviewed && r.startsWith('≠ ') && (
              <select
                aria-label={translate('Resolve conflict') + ' · ' + r.slice(2)}
                value={Object.hasOwn(decisions, r.slice(2)) ? decisions[r.slice(2)] : 'both'}
                onChange={(e) => setDecisions({ ...decisions, [r.slice(2)]: e.target.value })}
              >
                <option value="both">{translate('Keep both · separate copy')}</option>
                <option value="local">{translate('Keep local version')}</option>
                <option value="remote">{translate('Use remote version · back up local')}</option>
              </select>
            )}
          </p>
        ))}
      </div>
      {reviewed && plan.some((r) => r.startsWith('≠ ')) && (
        <small>
          {translate(
            'To keep this version, review and accept it on the other device. Keeping both leaves the conflict visible.',
          )}
        </small>
      )}
    </>
  )
}
function App() {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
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
  const [detail, setDetail] = useState('')
  const [address, setAddress] = useState('')
  const imageFile = useRef<HTMLInputElement>(null)
  const currentTarget = useRef('')
  const stateRequest = useRef(0)
  const selected =
    desktop?.peers.find((p) => p.pin === (pin || desktop.last))?.pin || desktop?.peers[0]?.pin || ''
  useEffect(() => {
    currentTarget.current = selected
    setMode('')
    setField('')
    setAddress('')
    preview('')
    selectJob('')
  }, [selected])
  useEffect(() => {
    if (mode === 'preview' && !desktop?.jobs.some((t) => t.id === job && t.available)) {
      setMode('')
      preview('')
    }
  }, [desktop, job, mode])
  const files = useRef<HTMLInputElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const refreshState = async () => {
    const sequence = ++stateRequest.current
    const state = (await callDesktop('state')) as DesktopState
    if (sequence !== stateRequest.current) return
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
        if (!payload.names.length) setError(translate('Select up to 128 regular files.'))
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
      <button onClick={() => setError('')} aria-label={translate('Close')}>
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
          <h1>{translate('Unlock desktop')}</h1>
          <p>{translate('Enter the single-use code shown in your Bridge terminal.')}</p>
          <input
            type="password"
            required
            autoFocus
            aria-label={translate('Local code')}
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button className="primary">
            {translate('Continue')}
            <ChevronRight />
          </button>
          <button type="button" onClick={switchLang}>
            <Languages />
            {english ? 'Türkçe' : 'English'}
          </button>
          {alert}
        </form>
      </div>
    )
  if (!desktop) return <div className="center">{alert || translate('Connecting…')}</div>
  const device =
    desktop.peers.find((deviceInfo) => deviceInfo.pin === (pin || desktop.last)) || desktop.peers[0]
  const targetPin = device?.pin
  const online = (deviceInfo: PairedDevice) => Date.now() - deviceInfo.seen < 10500
  const previewJob = desktop.jobs.find((item) => item.id === job && item.available)
  const sourceDevice = desktop.peers.find((p) => p.pin === previewJob?.pin)
  const canOpenLink =
    !!sourceDevice && online(sourceDevice) && sourceDevice.permissions.includes('link')
  const local = desktop.host === '127.0.0.1'
  const sections = [
    translate('Devices'),
    translate('Transfers'),
    translate('Sync'),
    translate('Settings'),
  ]
  const icons = [MonitorSmartphone, ArrowLeftRight, FolderSync, Settings2]
  const hasPermission = (kind: string) => device?.permissions.includes(kind)
  const send = async (list: File[], kind = 'file') =>
    runAction(async () => {
      if (!targetPin || !hasPermission(kind)) throw Error('DENIED')
      setBusy(true)
      try {
        for (const f of list)
          if (native) {
            if (f.type.startsWith('image/') || /\.png$/i.test(f.name)) throw Error('INVALID')
            await callDesktop('text', { pin: targetPin, kind, text: await f.text() })
          } else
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
  const filteredJobs = desktop.jobs.filter((job) => {
    const name = desktop.peers.find((peer) => peer.pin === job.pin)?.name ?? ''
    return (
      (filter === 'all' || filter === job.dir || (filter === 'active' && !isTerminal(job))) &&
      (job.name + ' ' + name)
        .toLocaleLowerCase(english ? 'en' : 'tr')
        .includes(query.trim().toLocaleLowerCase(english ? 'en' : 'tr'))
    )
  })
  const rows = (jobs: Transfer[]) =>
    jobs.length ? (
      jobs.map((transfer) => (
        <div key={transfer.id} className="row transfer-row">
          <span
            className={
              'badge type-' +
              (transfer.kind === 'file'
                ? /\.pdf$/i.test(transfer.name)
                  ? 'pdf'
                  : 'file'
                : transfer.kind)
            }
          >
            {transfer.kind === 'link' ? (
              <Link2 />
            ) : transfer.kind === 'clipboard' ? (
              <Clipboard />
            ) : /\.(png|jpe?g|webp|heic)$/i.test(transfer.name) ? (
              <FileImage />
            ) : (
              <FileText />
            )}
          </span>
          <div className="grow">
            <button
              className="file-detail"
              title={transfer.name}
              aria-expanded={detail === transfer.id}
              onClick={() => setDetail(detail === transfer.id ? '' : transfer.id)}
            >
              {transfer.name}
            </button>
            {detail === transfer.id && (
              <small className="expanded">
                {statusLabel(transfer.kind)} · {formatBytes(transfer.offset)} /{' '}
                {formatBytes(transfer.size)} ·{' '}
                {new Date(transfer.touched).toLocaleString(english ? 'en-GB' : 'tr-TR')}
              </small>
            )}
            {transfer.content && transfer.content !== 'ready' && (
              <small role="status">{statusLabel(transfer.content)}</small>
            )}
            <small>
              {transfer.dir === 'in' ? (
                <ArrowDownLeft aria-label={translate('Incoming transfer')} />
              ) : (
                <ArrowUpRight aria-label={translate('Outgoing transfer')} />
              )}
              {desktop.peers.find((deviceInfo) => deviceInfo.pin === transfer.pin)?.name || '—'} ·{' '}
              {formatBytes(transfer.size)} {transfer.error && statusLabel(transfer.error)}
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
          <div className="transfer-meta">
            <span className={'status ' + transfer.status}>
              {transfer.status === 'done' ? (
                <CheckCircle2 />
              ) : !isTerminal(transfer) ? (
                <Clock3 />
              ) : (
                <X />
              )}
              {statusLabel(transfer.status)}
            </span>
            {transfer.touched > 0 && (
              <time dateTime={new Date(transfer.touched).toISOString()}>
                {new Date(transfer.touched).toLocaleTimeString(english ? 'en-GB' : 'tr-TR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            )}
          </div>
          {transfer.relative && (
            <small>
              <FolderSync />
              {transfer.relative}
            </small>
          )}
          {transfer.relative && transfer.status === 'done' && (
            <button onClick={() => controlTransfer(transfer, 'importFolder')}>
              {translate('Copy to folder')}
            </button>
          )}
          {transfer.status === 'pending' ? (
            <>
              <button className="primary" onClick={() => controlTransfer(transfer, 'accept')}>
                {translate('Accept')}
              </button>
              <button onClick={() => controlTransfer(transfer, 'denied')}>
                {translate('Decline')}
              </button>
            </>
          ) : (
            !isTerminal(transfer) && (
              <>
                {['queued', 'sending', 'receiving', 'waiting'].includes(transfer.status) && (
                  <button onClick={() => controlTransfer(transfer, 'pause')}>
                    {translate('Pause')}
                  </button>
                )}
                {['paused', 'failed'].includes(transfer.status) && (
                  <button onClick={() => controlTransfer(transfer, 'resume')}>
                    {translate('Resume')}
                  </button>
                )}
                <button onClick={() => controlTransfer(transfer, 'cancelled')}>
                  {translate('Cancel')}
                </button>
              </>
            )
          )}
          {!!transfer.available &&
            transfer.status === 'done' &&
            transfer.dir === 'in' &&
            transfer.kind === 'link' && (
              <button
                onClick={() =>
                  runAction(async () => {
                    const response = await callDesktop('preview', {
                      id: transfer.id,
                      pin: transfer.pin,
                    })
                    if (currentTarget.current !== targetPin) return
                    preview(response.url)
                    selectJob(transfer.id)
                    dialog('preview')
                  })
                }
              >
                {translate('Review')}
              </button>
            )}
          {!!transfer.available &&
            transfer.status === 'done' &&
            transfer.dir === 'in' &&
            transfer.kind === 'clipboard' && (
              <>
                <button
                  onClick={() => dispatchAction('copy', { id: transfer.id, pin: transfer.pin })}
                >
                  {translate('Copy to clipboard')}
                </button>
                <button
                  onClick={() => dispatchAction('save', { id: transfer.id, pin: transfer.pin })}
                >
                  {translate('Save as file')}
                </button>
              </>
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
      <div className="empty">
        <Inbox />
        {tab === 1 && (filter !== 'all' || query)
          ? translate('No matching transfers.')
          : translate('No transfers yet.')}
      </div>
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
        <b>{local ? translate('This computer only') : translate('Available on local network')}</b>
        <small>
          {desktop.host}:{desktop.port}
        </small>
      </div>
    </div>
  )
  const addDeviceButton = (
    <button className="primary" onClick={() => dialog('pair')}>
      <Plus />
      {device ? translate('Add device') : translate('Connect your first device')}
    </button>
  )
  return (
    <div className="layout">
      <aside>
        <Logo />
        <nav aria-label={translate('Main menu')}>
          {sections.map((n, i) => {
            const Icon = icons[i]
            return (
              <button
                key={i}
                aria-current={tab === i ? 'page' : undefined}
                onClick={() => setTab(i)}
              >
                <Icon />
                {n}
              </button>
            )
          })}
        </nav>
        <div className="side-foot">
          <BridgeLines />
          <div className="workstation">
            <Monitor />
            <div>
              <strong>{desktop.name}</strong>
              <small>{translate('This computer')}</small>
            </div>
          </div>
          {hostInfo}
        </div>
      </aside>
      <main>
        <header>
          <div>
            <h1>{sections[tab]}</h1>
            <small className="subtitle">
              {
                [
                  translate('Manage your devices and sharing permissions.'),
                  translate('Track incoming and outgoing files.'),
                  translate('Compare folders and review changes.'),
                  translate('Network and app preferences.'),
                ][tab]
              }
            </small>
          </div>
          {tab === 0 && device && addDeviceButton}
          {tab === 1 && (
            <button onClick={() => dispatchAction('openFolder')}>
              <FolderOpen />
              {translate('Inbox')}
            </button>
          )}
        </header>
        {!mode && alert}
        {desktop.pending.map((p) => (
          <section key={p.id}>
            <h2>
              {translate('Pairing request')} · {p.name}
            </h2>
            <code>{p.pin}</code>
            <p>{translate('Compare fingerprints. Accepting allows file requests.')}</p>
            <button
              className="primary"
              onClick={() => {
                dialog('')
                dispatchAction('approve', { id: p.id, accept: true })
              }}
            >
              {translate('Approve')}
            </button>
            <button onClick={() => dispatchAction('approve', { id: p.id, accept: false })}>
              {translate('Decline')}
            </button>
          </section>
        ))}
        {desktop.control && (
          <section>
            {desktop.control.name} · {translate('Remote input')}{' '}
            {desktop.control.status === 'pending' && (
              <button
                onClick={() => dispatchAction('control', { id: desktop.control?.id, accept: true })}
              >
                {translate('Allow')}
              </button>
            )}
            <button className="danger" onClick={() => dispatchAction('stop')}>
              {translate('Stop control')}
            </button>
          </section>
        )}
        {tab === 0 &&
          (!device ? (
            <div className="intro">
              <PairArtwork />
              <h2>{translate('Connect your devices')}</h2>
              <p>{translate('Share photos, files and links with devices on your network.')}</p>
              {local && (
                <small>
                  {translate('Select a private network interface before connecting your phone.')}
                </small>
              )}
              {addDeviceButton}
              {local && (
                <button onClick={() => setTab(3)}>
                  {translate('Set up local network')}
                  <ChevronRight />
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="device-card">
                <div className="row target-row">
                  <span className="badge device-icon">
                    <MonitorSmartphone />
                  </span>
                  <div className="grow">
                    <select
                      aria-label={translate('Target')}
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
                      <span className={online(device) ? 'online' : 'offline'}>
                        {online(device) ? translate('Connected') : translate('Offline')}
                      </span>{' '}
                      · {device.permissions.map(statusLabel).join(', ') || '—'}
                    </small>
                  </div>
                  {device.remoteGrants.some((permission) =>
                    ['media', 'presentation'].includes(permission),
                  ) && (
                    <button onClick={() => dialog('playback')}>
                      <PlayCircle />
                      {statusLabel('playback')}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setConfirmation('')
                      dialog('permissions')
                    }}
                  >
                    <ShieldCheck />
                    {translate('Permissions')}
                  </button>
                </div>
                {native && dropBatch && dropBatch.names.length > 0 && (
                  <section>
                    <strong>{dropBatch.names.join(', ')}</strong>
                    <p>
                      {translate('Destination')} · {device.name}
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
                      {translate('Send')}
                    </button>
                    <button onClick={() => setBatch(undefined)}>{translate('Cancel')}</button>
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
                  <FolderArtwork />
                  <span className="drop-copy">
                    <strong>{busy ? translate('Preparing…') : translate('Drop files here')}</strong>
                    <span className="pick-action">
                      <FileUp />
                      {hasPermission('file')
                        ? translate('Choose files')
                        : translate('File permission required')}
                    </span>
                  </span>
                </button>
                <div className="tools quick-actions">
                  <button
                    aria-label={translate('Send to clipboard')}
                    title={
                      !hasPermission('clipboard') ? translate('Enable clipboard access') : undefined
                    }
                    onClick={() => dialog(hasPermission('clipboard') ? 'clipboard' : 'permissions')}
                  >
                    <Clipboard />
                    {translate('Send to clipboard')}
                    {!hasPermission('clipboard') && <LockKeyhole />}
                  </button>
                  <button
                    aria-label={translate('Send link')}
                    title={!hasPermission('link') ? translate('Enable link access') : undefined}
                    onClick={() => dialog(hasPermission('link') ? 'link' : 'permissions')}
                  >
                    <Link2 />
                    {translate('Send link')}
                    {!hasPermission('link') && <LockKeyhole />}
                  </button>
                  <button onClick={() => dispatchAction('openFolder')}>
                    <FolderOpen />
                    {translate('Inbox')}
                  </button>
                </div>
              </div>
            </>
          ))}
        {tab < 2 && (device || tab === 1) && (
          <>
            <div className="bar">
              <h2>{tab === 0 ? translate('Recent transfers') : translate('Activity')}</h2>
              {tab === 0 && (
                <button onClick={() => setTab(1)}>
                  {translate('View all')}
                  <ChevronRight />
                </button>
              )}
            </div>
            {tab === 1 && (
              <div className="filters">
                <label>
                  <Search />
                  <input
                    type="search"
                    aria-label={translate('Search transfers')}
                    placeholder={translate('Find a file or device')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <select
                  aria-label={translate('Filter transfers')}
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                >
                  <option value="all">{translate('All')}</option>
                  <option value="in">{translate('Received')}</option>
                  <option value="out">{translate('Sent')}</option>
                  <option value="active">{translate('In progress')}</option>
                </select>
              </div>
            )}
            <div className="history">
              {rows(
                tab === 0
                  ? desktop.jobs.filter((transfer, i) => i < 5 || transfer.status === 'pending')
                  : filteredJobs,
              )}
            </div>
          </>
        )}
        {tab === 2 && (
          <>
            {device?.permissions.includes('folder') ? (
              <div className="panel sync-panel">
                <FolderSyncPanel
                  key={(targetPin || '') + (device?.share?.rev || '')}
                  device={device}
                  run={runAction}
                />
              </div>
            ) : (
              <section className="panel setup-note">
                <FolderSync />
                <div className="grow">
                  <h2>{translate('Folder sync')}</h2>
                  <p>
                    {device
                      ? translate('Enable folder access for this device.')
                      : translate(
                          'Connect a device to start sharing. Local backups remain available below.',
                        )}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setTab(0)
                    dialog(device ? 'permissions' : 'pair')
                  }}
                >
                  {device ? translate('Permissions') : translate('Connect device')}
                </button>
              </section>
            )}
            <RecoveryPanel t={translate} call={callDesktop} run={runAction} native={native} />
          </>
        )}
        {tab === 3 && (
          <div className="panel settings">
            <h2>{translate('This computer')}</h2>
            {hostInfo}
            {native ? (
              <>
                <p>
                  {translate('The selected interface is used after quitting and reopening Bridge.')}
                </p>
                <select
                  aria-label={translate('Network interface')}
                  value={desktop.nextHost}
                  onChange={(e) => dispatchAction('bind', { host: e.target.value })}
                >
                  {desktop.addresses.map((host) => (
                    <option key={host} value={host}>
                      {host === '127.0.0.1' ? translate('This computer only') : host}
                    </option>
                  ))}
                </select>
                {desktop.nextHost !== desktop.host && (
                  <small>
                    {translate('Pending restart')} · {desktop.nextHost}
                  </small>
                )}
              </>
            ) : (
              <>
                <p>{translate('Quit Bridge and relaunch on your chosen network address.')}</p>
                {desktop.addresses
                  .filter((a) => a !== '127.0.0.1')
                  .map((a) => (
                    <code key={a}>npm start -- {a}</code>
                  ))}
              </>
            )}
            <h3>{translate('Received files')}</h3>
            <code>{desktop.inbox}</code>
            <h3>{translate('Certificate fingerprint')}</h3>
            <code>{desktop.pin}</code>
            <button onClick={switchLang}>
              <Languages />
              {english ? 'Türkçe' : 'English'}
            </button>
            {native && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.tray}
                    onChange={(e) => dispatchAction('tray', { value: e.target.checked })}
                  />
                  {translate('Minimize to tray')}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.startup}
                    onChange={(e) => dispatchAction('startup', { value: e.target.checked })}
                  />
                  {translate('Launch on login')}
                </label>
              </>
            )}
            <h3>Web · {translate('Shortcuts')}</h3>
            {desktop.web ? (
              <>
                <button onClick={() => issue('upload')}>Web</button>
                <button onClick={() => issue('shortcut')}>{translate('Shortcut')}</button>
                <button
                  onClick={() => {
                    setTicket('')
                    dispatchAction('webStop')
                  }}
                >
                  {translate('Revoke')}
                </button>
                <code>{ticket}</code>
              </>
            ) : (
              <p>{translate('Trusted HTTPS required. You can use the native client.')}</p>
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
              {translate('Quit')}
            </button>
          </div>
        )}
      </main>
      <dialog ref={modal} onCancel={() => dialog('')}>
        <div className="bar">
          <h2>
            {mode === 'pair'
              ? translate('Connect device')
              : mode === 'permissions'
                ? device?.name
                : statusLabel(mode === 'preview' ? 'link' : mode)}
          </h2>
          <button onClick={() => dialog('')} aria-label={translate('Close')}>
            <X />
          </button>
        </div>
        {alert}
        {mode === 'pair' && (
          <>
            {local && (
              <p>{translate('Local test only. Choose a LAN address in Settings for phones.')}</p>
            )}
            {invite && invite.expires > Date.now() ? (
              <>
                <div className="qr">
                  <QRCodeSVG value={JSON.stringify(invite)} size={210} marginSize={3} />
                </div>
                <small>
                  {translate('Time left')} · {Math.ceil((invite.expires - Date.now()) / 1000)} s
                </small>
                <textarea
                  aria-label={translate('Invitation')}
                  readOnly
                  value={JSON.stringify(invite)}
                  onFocus={(e) => e.target.select()}
                />
              </>
            ) : (
              <button
                className="primary"
                onClick={() =>
                  runAction(async () => setInvite((await callDesktop('invite')).invite))
                }
              >
                <ScanLine />
                {translate('Create QR code')}
              </button>
            )}
            {desktop.discovery && (
              <>
                <h3>Bonjour</h3>
                {!desktop.discovery.ready && (
                  <p>{translate('Discovery unavailable. Use QR or manual pairing.')}</p>
                )}
                {desktop.discovery.items.map((deviceInfo) => (
                  <small key={deviceInfo.label}>
                    {deviceInfo.label} · {deviceInfo.host}:{deviceInfo.port}
                  </small>
                ))}
              </>
            )}
            <h3>{translate('Connect manually')}</h3>
            <textarea
              placeholder={translate('Paste the invitation from the other device')}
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
              {busy ? translate('Waiting for approval') : translate('Connect')}
            </button>
          </>
        )}
        {mode === 'playback' && device && <RemotePanel device={device} key={device.pin} />}
        {mode === 'permissions' && device && (
          <>
            <code>{targetPin}</code>
            {device.port && (
              <details className="reconnect">
                <summary>{translate('Update connection')}</summary>
                <small>
                  {translate(
                    'Enter the new private IPv4 address and port. Bridge verifies the device certificate before updating.',
                  )}
                </small>
                <input
                  placeholder="192.168.1.25:47361"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
                <button
                  onClick={() =>
                    runAction(async () => {
                      const [host, port] = address.trim().split(':')
                      await callDesktop('refresh', {
                        pin: targetPin,
                        address: address ? { host, port: Number(port) } : undefined,
                      })
                      dialog('')
                    })
                  }
                >
                  {address ? translate('Verify and update') : translate('Retry now')}
                </button>
              </details>
            )}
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
                  {translate('Automatically accept files from this device')}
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
            {device.port &&
              (online(device) && device.remoteGrants.includes('monitor') ? (
                <SystemMonitor key={targetPin} pin={targetPin} />
              ) : (
                <small>{translate('Offline or monitoring permission required')}</small>
              ))}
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
              {confirm === targetPin ? translate('Revoke access now') : translate('Forget device')}
            </button>
          </>
        )}
        {['clipboard', 'link'].includes(mode) && (
          <>
            <p>
              {translate('Destination')} · <strong>{device?.name}</strong>
            </p>
            {mode === 'clipboard' && (
              <>
                <input
                  hidden
                  type="file"
                  accept="image/png"
                  ref={imageFile}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void send([f], 'clipboard')
                  }}
                />
                <button
                  disabled={busy}
                  onClick={() =>
                    native
                      ? runAction(async () => {
                          await callDesktop('pick', { pin: targetPin, kind: 'clipboard' })
                          dialog('')
                        })
                      : imageFile.current?.click()
                  }
                >
                  <FileImage />
                  {translate('Select and send PNG')}
                </button>
                <small>{translate('Up to 20 MiB and 36 million pixels.')}</small>
              </>
            )}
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
              {translate('Send')}
            </button>
          </>
        )}
        {mode === 'preview' && link && (
          <>
            <h3>{new URL(link).hostname}</h3>
            <code>{link}</code>
            {link.startsWith('http:') && <p>HTTP · {translate('Unencrypted')}</p>}
            {!canOpenLink && (
              <p role="status">
                {translate('Source device offline. You can still copy the link.')}
              </p>
            )}
            <button
              disabled={!canOpenLink}
              onClick={() => {
                dispatchAction('openLink', { id: job, pin: previewJob?.pin })
                dialog('')
              }}
            >
              {translate('Open')}
            </button>
            <button
              onClick={() => {
                dispatchAction('copy', { id: job, pin: previewJob?.pin })
                dialog('')
              }}
            >
              {translate('Copy')}
            </button>
            <button
              className="danger"
              onClick={() => {
                dispatchAction('discard', { id: job, pin: previewJob?.pin })
                dialog('')
              }}
            >
              {translate('Decline')}
            </button>
          </>
        )}
      </dialog>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
