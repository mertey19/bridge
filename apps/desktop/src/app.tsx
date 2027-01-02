import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { QRCodeSVG } from 'qrcode.react'
import {
  Smartphone,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  AppWindow,
  PictureInPicture2,
  ArrowRight,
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
import { PhonePanel, type PhoneState } from './phone'
import { RecoveryPanel } from './recovery'
import { DevicePortrait, RateGraph, TransferNotice } from './experience'
import './app.css'
import './experience.css'
import './workspace.css'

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
  rates?: number[]
}
type DesktopState = {
  phone?: PhoneState | null
  miniShortcut?: boolean
  tray?: boolean
  startup?: boolean
  nextHost?: string
  suggestedHost: string
  windows: boolean
  explorer: boolean
  notifications: boolean
  liveClipboard?: { pin: string; expires: number }
  shellSelection?: { id: string; file: string }
  update?: { enabled: boolean; status: string; version?: string }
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
type CommandPayload = Record<string, unknown>
const native = '__TAURI_INTERNALS__' in window
const mini = native && location.search === '?mini'
const windowEvents = { target: mini ? 'mini' : 'main' }
type DropPoint = { x: number; y: number }
function deviceAtPoint({ x, y }: DropPoint) {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-peer]')?.dataset.peer || ''
}
const accents = ['Blue', 'Violet', 'Teal', 'Rose'] as const
const openWindow = (mini: boolean) => invoke('open_window', { mini })
let session = sessionStorage.getItem('bridge') || ''
let english = localStorage.getItem('lang') !== 'tr'
type Message = keyof typeof turkish
const translate = (message: Message) => (english ? message : turkish[message])
const statusLabels: Record<string, Message> = {
  copied: 'Copied to clipboard',
  saved: 'Saved to inbox',
  used: 'Used',
  expired: 'Expired',
  declined: 'Declined',
  revoked: 'Permission revoked',
  playback: 'Remote',
  presenter: 'Slide previews and speaker notes',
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
const statusLabel = (status: string) =>
  statusLabels[status] ? translate(statusLabels[status]) : status
const formatBytes = (bytes: number) =>
  bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KiB'
      : (bytes / 1048576).toFixed(1) + ' MiB'
async function postToDesktop(path: string, body: BodyInit, headers: Record<string, string> = {}) {
  const response = await fetch(path, {
    method: 'POST',
    body,
    headers: { Authorization: 'Bearer ' + session, ...headers },
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}
const callDesktop = (action: string, payload: CommandPayload = {}) =>
  native
    ? invoke<Record<string, any>>('bridge', { request: { action, ...payload } })
    : postToDesktop('/api', JSON.stringify({ action, ...payload }))
function RemotePanel({ device }: { device: PairedDevice }) {
  const modes = ['presentation', 'media'].filter((mode) => device.remoteGrants.includes(mode))
  const [selection, setSelection] = useState(modes[0])
  const group = modes.includes(selection) ? selection : modes[0]
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [feedback, setFeedback] = useState<Record<string, any>>({})
  const [livePreview, setLivePreview] = useState(false)
  const [slidePreview, setSlidePreview] = useState<{
    image?: string
    next?: string
    notes?: string
    aspect?: number
    slide?: number
  }>()
  const [laserPoint, setLaserPoint] = useState<{ x: number; y: number }>()
  const [showStartedAt, setShowStartedAt] = useState(0)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [fullScreen, setFullScreen] = useState(false)
  const canPreview = group === 'presentation' && device.remoteGrants.includes('presenter')
  useEffect(() => {
    if (!showStartedAt) {
      setElapsedSeconds(0)
      return
    }
    const updateElapsedTime = () =>
      setElapsedSeconds(Math.floor((Date.now() - showStartedAt) / 1000))
    updateElapsedTime()
    const timer = setInterval(updateElapsedTime, 1000)
    return () => clearInterval(timer)
  }, [showStartedAt])
  useEffect(() => {
    if (!laserPoint) return
    const timer = setTimeout(() => setLaserPoint(undefined), 1250)
    return () => clearTimeout(timer)
  }, [laserPoint])
  useEffect(() => {
    if (!canPreview) {
      setLivePreview(false)
      setSlidePreview(undefined)
    }
  }, [canPreview])
  useEffect(() => {
    if (!canPreview || !livePreview || busy) return
    let stopped = false
    let timer: number
    async function refreshSlides() {
      if (document.hidden) {
        setSlidePreview(undefined)
        timer = window.setTimeout(refreshSlides, 2200)
        return
      }
      try {
        const result = await callDesktop('playback', {
          pin: device.pin,
          group: 'presentation',
          op: 'preview',
        })
        if (stopped) return
        setSlidePreview(result)
        setShowStartedAt((previous) => previous || Date.now())
        setFeedback((previous) => ({
          ...previous,
          presentation: {
            name: result.name,
            slide: result.slide,
            black: result.black,
            running: true,
          },
        }))
        setNotice('')
      } catch (cause) {
        if (stopped) return
        const reason = cause instanceof Error ? cause.message : String(cause)
        if (reason !== 'BUSY') {
          setSlidePreview(undefined)
          setLivePreview(false)
          setNotice(statusLabel(reason))
        }
      }
      timer = window.setTimeout(refreshSlides, 2200)
    }
    void refreshSlides()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [device.pin, canPreview, livePreview, busy])
  if (!group) return <p>{translate('Allow presentations or media on the other device.')}</p>
  const playerState = feedback[group] || {}
  const sendPlaybackCommand = async (operation: string, point?: { x: number; y: number }) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const player =
        group === 'media' && ['toggle', 'next', 'previous', 'forward', 'rewind'].includes(operation)
          ? playerState.player
          : undefined
      const reply = await callDesktop('playback', {
        group,
        op: operation,
        player,
        pin: device.pin,
        ...point,
      })
      if (operation === 'laser') {
        setLaserPoint(point)
        return
      }
      if (group === 'presentation') {
        setSlidePreview(undefined)
        if (operation === 'exit' || reply.running === false) {
          setLivePreview(false)
          setShowStartedAt(0)
        } else if (operation === 'start' || reply.running)
          setShowStartedAt((previous) =>
            operation === 'start' ? Date.now() : previous || Date.now(),
          )
      }
      setFeedback((previous) => ({
        ...previous,
        [group]: reply.volume === undefined ? reply : { ...previous[group], ...reply },
      }))
    } catch (error) {
      setSlidePreview(undefined)
      setFeedback((previous) => ({ ...previous, [group]: {} }))
      setNotice(statusLabel(error instanceof Error ? error.message : String(error)))
    } finally {
      setBusy(false)
    }
  }
  function playbackButton(operation: string, caption: string, icon?: React.ReactNode) {
    const capabilityByOperation: Record<string, string> = {
      next: 'canNext',
      previous: 'canPrevious',
      toggle: 'canToggle',
    }
    const unsupported = group === 'media' && playerState[capabilityByOperation[operation]] === false
    return (
      <button
        key={operation}
        title={unsupported ? statusLabel('UNSUPPORTED') : undefined}
        disabled={busy || unsupported}
        onClick={() => sendPlaybackCommand(operation)}
      >
        {icon}
        {caption}
      </button>
    )
  }
  return (
    <div className={'remote' + (fullScreen ? ' expanded-remote' : '')}>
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
        <strong>{playerState.title || playerState.name || statusLabel(group)}</strong>
        {playerState.slide > 0 && (
          <span>
            {translate('Slide')} {playerState.slide}
          </span>
        )}
        {group === 'presentation' && showStartedAt > 0 && (
          <time>
            {String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:
            {String(elapsedSeconds % 60).padStart(2, '0')}
          </time>
        )}
        {playerState.running === false && <span>{translate('Slide show ended')}</span>}
        {playerState.state && <span>{playerState.state}</span>}
        {typeof playerState.volume === 'number' && (
          <span>
            {translate('Volume')} {playerState.volume}%{' '}
            {playerState.muted ? translate('· Muted') : ''}
          </span>
        )}
        {busy && <span>{translate('Waiting for response…')}</span>}
      </div>
      {notice && <p role="alert">{notice}</p>}
      {group === 'presentation' && (
        <>
          <div className="presenter-actions">
            {canPreview && (
              <button
                aria-pressed={livePreview}
                onClick={() => {
                  setSlidePreview(undefined)
                  setLivePreview(!livePreview)
                }}
              >
                {translate('Live preview')}
              </button>
            )}
            <button onClick={() => setFullScreen(!fullScreen)}>
              {fullScreen ? translate('Leave full screen') : translate('Full screen')}
            </button>
          </div>
          <button
            title={translate('Tap to point in PowerPoint')}
            aria-label={translate('Tap to point in PowerPoint')}
            style={{ aspectRatio: slidePreview?.aspect || 16 / 9 }}
            className="laser-pad"
            disabled={busy}
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect()
              const x = event.detail
                ? Math.round(((event.clientX - bounds.left) * 1000) / bounds.width)
                : 500
              const y = event.detail
                ? Math.round(((event.clientY - bounds.top) * 1000) / bounds.height)
                : 500
              void sendPlaybackCommand('laser', { x, y })
            }}
          >
            {slidePreview?.image ? (
              <img
                alt={translate('Current slide')}
                src={'data:image/jpeg;base64,' + slidePreview.image}
              />
            ) : (
              translate('Tap to point in PowerPoint')
            )}
            {laserPoint && (
              <i
                className="laser"
                style={{ left: laserPoint.x / 10 + '%', top: laserPoint.y / 10 + '%' }}
              />
            )}
          </button>
          {slidePreview && (
            <div className="presenter-preview">
              {slidePreview.next && (
                <figure>
                  <figcaption>{translate('Next slide')}</figcaption>
                  <img
                    alt={translate('Next slide')}
                    src={'data:image/jpeg;base64,' + slidePreview.next}
                  />
                </figure>
              )}
              {slidePreview.notes && (
                <div>
                  <strong>{translate('Speaker notes')}</strong>
                  <p>{slidePreview.notes}</p>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <div className="remote-keys">
        {playbackButton('previous', translate('Previous'), <SkipBack />)}
        {playbackButton('next', translate('Next'), <SkipForward />)}
        {group === 'presentation' ? (
          <>
            {playbackButton('start', translate('Start'), <Play />)}
            {playbackButton('exit', translate('Exit'), <Square />)}
            {playbackButton(
              'black',
              playerState.black ? translate('Show slide') : translate('Black out'),
              <Moon />,
            )}
          </>
        ) : (
          <>
            {playbackButton('toggle', translate('Play / pause'), <PlayCircle />)}
            {playbackButton('volume', translate('Volume level'), <Volume2 />)}
            {playbackButton('quieter', translate('Quieter'))}
            {playbackButton('louder', translate('Louder'))}
            {playbackButton(
              'mute',
              playerState.muted ? translate('Unmute') : translate('Mute'),
              <VolumeX />,
            )}
            {playerState.canSeek && (
              <>
                {playbackButton('rewind', '−10 s')}
                {playbackButton('forward', '+10 s')}
              </>
            )}
          </>
        )}
        {playbackButton('status', translate('Refresh'))}
      </div>
    </div>
  )
}
function SystemMonitor({ pin }: { pin: string }) {
  const [metrics, setMetrics] = useState<{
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
  const [stale, setStale] = useState(false)
  useEffect(() => {
    let isMounted = true,
      refreshTimer: number
    const refresh = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const sample = await callDesktop('monitor', { pin })
          if (isMounted) {
            if (!Number.isFinite(sample.at) || Math.abs(Date.now() - sample.at) > 15000)
              setStale(true)
            else {
              setMetrics(sample)
              setStale(false)
            }
          }
        } else if (isMounted) setStale(true)
      } catch {
        if (isMounted) setStale(true)
      }
      if (isMounted) refreshTimer = window.setTimeout(refresh, 1800)
    }
    refresh()
    return () => {
      isMounted = false
      clearTimeout(refreshTimer)
    }
  }, [pin])
  return (
    <div aria-live="polite">
      {stale ? (
        <p>{translate('Offline or monitoring permission required')}</p>
      ) : metrics ? (
        <>
          <p>
            CPU {metrics.cpu?.toFixed(1) ?? '—'}% · RAM {formatBytes(metrics.ram)} /{' '}
            {formatBytes(metrics.ramTotal)}
          </p>
          <p>
            {translate('Disk')} {formatBytes(metrics.disk)} / {formatBytes(metrics.diskTotal)}
          </p>
          <p>
            GPU ·{' '}
            {metrics.gpu === null || metrics.gpu === undefined
              ? metrics.gpuStatus === 'permission'
                ? translate('Permission required')
                : translate('Unsupported')
              : metrics.gpu.toFixed(1) + '%'}
          </p>
          {metrics.gpuAt && (
            <small>
              {metrics.gpuSource} ·{' '}
              {new Date(metrics.gpuAt).toLocaleTimeString(english ? 'en-GB' : 'tr-TR')}
            </small>
          )}
          <small>{translate('Temperature unsupported')}</small>
          <small>{metrics.source}</small>
        </>
      ) : (
        <p>{translate('Sampling…')}</p>
      )}
      {metrics && (
        <small>{new Date(metrics.at).toLocaleTimeString(english ? 'en-GB' : 'tr-TR')}</small>
      )}
    </div>
  )
}
const isTerminal = (transfer: Transfer) => ['done', 'denied', 'cancelled'].includes(transfer.status)
function Logo() {
  return (
    <div className="logo">
      <span className="logo-mark">
        <img src="./bridge.svg" alt="" width="38" />
      </span>
      <span className="wordmark">Bridge</span>
    </div>
  )
}
function FolderSyncPanel({
  device,
  runAction,
}: {
  device?: PairedDevice
  runAction: (operation: () => Promise<unknown>) => Promise<void>
}) {
  const currentShare = device?.share
  const [direction, setDirection] = useState(currentShare?.mode || 'both')
  const [folder, setFolder] = useState(currentShare?.dir || '')
  const [exclude, setExclude] = useState(currentShare?.exclude.join(', ') || '')
  const [allowRemove, setAllowRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [plan, setPlan] = useState<string[]>([])
  const [reviewed, setReviewed] = useState(false)
  const [restoreMissing, setRestoreMissing] = useState(false)
  const [decisions, setDecisions] = useState<Record<string, string>>({})
  const changeLabels: Record<string, string> = {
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
  const settingsChanged =
    !currentShare ||
    direction !== currentShare.mode ||
    folder !== currentShare.dir ||
    exclude !== currentShare.exclude.join(', ')
  useEffect(() => {
    setPlan([])
    setReviewed(false)
    setDecisions({})
  }, [direction, folder, exclude, allowRemove, currentShare?.paused, allowed])
  const canReview =
    currentShare && !settingsChanged && !currentShare.paused && direction !== 'source'
  const syncActions = [
    { operation: 'select', label: translate('Save'), disabled: false },
    { operation: 'preview', label: translate('Preview'), disabled: !canReview },
    { operation: 'apply', label: translate('Apply'), disabled: !canReview || !reviewed },
    { operation: 'undo', label: translate('Undo'), disabled: !canReview },
    currentShare?.paused
      ? { operation: 'resume', label: translate('Resume'), disabled: false }
      : { operation: 'pause', label: translate('Pause'), disabled: !currentShare },
  ]
  const runSync = (operation: string) =>
    runAction(async () => {
      setBusy(true)
      setReviewed(false)
      try {
        const result = await callDesktop('sync', {
          op: operation,
          folder,
          pin: device?.pin,
          mode: direction,
          exclude: exclude
            .split(',')
            .map((pattern) => pattern.trim())
            .filter(Boolean),
          allowRemove,
          restoreMissing,
          decisions: operation === 'apply' ? decisions : {},
        })
        setDecisions({})
        if (operation === 'preview') setRestoreMissing(false)
        setPlan(result.items)
        setReviewed(operation === 'preview')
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
        <select value={direction} onChange={(event) => setDirection(event.target.value)}>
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
              runAction(async () => {
                const { dir: selectedFolder } = await callDesktop('folderPick')
                if (selectedFolder) setFolder(selectedFolder)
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
          onChange={(event) => setFolder(event.target.value)}
        />
      </div>
      <input
        aria-label={translate('Exclusions')}
        value={exclude}
        placeholder={translate('Excluded names, comma separated')}
        onChange={(event) => setExclude(event.target.value)}
      />
      <label>
        <input
          type="checkbox"
          checked={allowRemove}
          onChange={(event) => setAllowRemove(event.target.checked)}
        />
        {translate('Move unchanged files deleted at the source to recovery')}
      </label>
      <div className="tools">
        {syncActions.map(({ operation, label, disabled }) => (
          <button
            key={operation}
            className={operation === 'apply' ? 'primary' : ''}
            disabled={busy || !allowed || !folder || disabled}
            onClick={() => runSync(operation)}
          >
            {label}
          </button>
        ))}
        {reviewed && (
          <button disabled={busy} onClick={() => runSync('reject')}>
            {translate('Reject plan')}
          </button>
        )}
      </div>
      {currentShare && !settingsChanged && (
        <small>{currentShare.paused ? translate('Paused') : translate('Sharing enabled')}</small>
      )}
      {!settingsChanged && !!device?.changes && !reviewed && (
        <p role="status">
          {device.changes} {translate('changes await review.')}
        </p>
      )}
      {reviewed && plan.some((change) => change.startsWith('? ')) && (
        <label>
          <input
            type="checkbox"
            checked={restoreMissing}
            onChange={(event) => setRestoreMissing(event.target.checked)}
          />
          {translate('Restore missing files. Leave unchecked to skip them.')}
        </label>
      )}
      <div className="review-list">
        {plan.map((change, changeIndex) => (
          <p key={changeIndex}>
            {change !== '✓' && changeLabels[change[0]] && <b>{changeLabels[change[0]]}</b>}
            <span>{change === '✓' ? translate('No changes') : change}</span>
            {reviewed && change.startsWith('≠ ') && (
              <select
                aria-label={translate('Resolve conflict') + ' · ' + change.slice(2)}
                value={
                  Object.hasOwn(decisions, change.slice(2)) ? decisions[change.slice(2)] : 'both'
                }
                onChange={(event) =>
                  setDecisions({ ...decisions, [change.slice(2)]: event.target.value })
                }
              >
                <option value="both">{translate('Keep both · separate copy')}</option>
                <option value="local">{translate('Keep local version')}</option>
                <option value="remote">{translate('Use remote version · back up local')}</option>
              </select>
            )}
          </p>
        ))}
      </div>
      {reviewed && plan.some((change) => change.startsWith('≠ ')) && (
        <small>
          {translate(
            'To keep this version, review and accept it on the other device. Keeping both leaves the conflict visible.',
          )}
        </small>
      )}
    </>
  )
}
const sections = {
  devices: {
    icon: MonitorSmartphone,
    title: 'Devices',
    subtitle: 'Manage your devices and sharing permissions.',
  },
  phone: {
    icon: Smartphone,
    title: 'iPhone',
    subtitle: 'Share and control from Safari on your home network.',
  },
  transfers: {
    icon: ArrowLeftRight,
    title: 'Transfers',
    subtitle: 'Track incoming and outgoing files.',
  },
  sync: { icon: FolderSync, title: 'Sync', subtitle: 'Compare folders and review changes.' },
  settings: { icon: Settings2, title: 'Settings', subtitle: 'Network and app preferences.' },
} as const
type Section = keyof typeof sections
const navigation = Object.keys(sections) as Section[]

function FilePreview({ transfer }: { transfer: Transfer }) {
  const [result, setResult] = useState<{ text?: string; image?: string; error?: string }>({})
  return (
    <div className="file-preview">
      {result.image ? (
        <img src={result.image} alt={transfer.name} />
      ) : result.text !== undefined ? (
        <pre>{result.text}</pre>
      ) : (
        <button
          onClick={() =>
            callDesktop('previewFile', { id: transfer.id })
              .then(setResult)
              .catch((error: unknown) =>
                setResult({
                  error: statusLabel(error instanceof Error ? error.message : String(error)),
                }),
              )
          }
        >
          {translate('Preview file')}
        </button>
      )}
      {result.error && <small role="alert">{result.error}</small>}
    </div>
  )
}

function App() {
  const [theme, setTheme] = useState(localStorage.getItem('appearance') || 'system')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    localStorage.getItem('compact') === 'true',
  )
  const [pinned, setPinned] = useState(false)
  const [accent, setAccent] = useState(localStorage.getItem('accent') || 'Blue')
  const [dragTargetPin, setDragTargetPin] = useState('')
  useEffect(() => {
    localStorage.setItem('accent', accent)
    document.documentElement.dataset.accent = accent
  }, [accent])
  useEffect(() => {
    localStorage.setItem('compact', String(sidebarCollapsed))
  }, [sidebarCollapsed])
  useEffect(() => {
    const syncAppearance = (event: StorageEvent) => {
      if (event.key === 'appearance') setTheme(event.newValue || 'system')
      if (event.key === 'accent') setAccent(event.newValue || 'Blue')
      if (event.key === 'lang') {
        english = event.newValue !== 'tr'
        setEnglish(english)
      }
    }
    window.addEventListener('storage', syncAppearance)
    return () => window.removeEventListener('storage', syncAppearance)
  }, [])
  const [setupStep, setSetupStep] = useState(0)
  useEffect(() => {
    localStorage.setItem('appearance', theme)
    document.documentElement.dataset.theme = theme
  }, [theme])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [desktop, setDesktop] = useState<DesktopState>(),
    [tab, setTab] = useState<Section>('devices'),
    [selectedPin, setSelectedPin] = useState(''),
    [dialogMode, setDialogMode] = useState(''),
    [error, setError] = useState(''),
    [invite, setInvite] = useState<PairingInvite>(),
    [dialogInput, setDialogInput] = useState(''),
    [code, setCode] = useState(''),
    [loggedIn, setLoggedIn] = useState(native || !!session),
    [isDragging, setIsDragging] = useState(false),
    [previewUrl, setPreviewUrl] = useState(''),
    [previewTransferId, setPreviewTransferId] = useState(''),
    [busy, setBusy] = useState(false),
    [ticket, setTicket] = useState(''),
    [confirmation, setConfirmation] = useState(''),
    [dropBatch, setDropBatch] = useState<{ batch: number; names: string[] }>(),
    [isEnglish, setEnglish] = useState(english)
  const [expandedTransferId, setExpandedTransferId] = useState('')
  const [address, setAddress] = useState('')
  const imageInput = useRef<HTMLInputElement>(null)
  const targetPinRef = useRef('')
  const stateRequest = useRef(0)
  const activePin =
    desktop?.peers.find((peer) => peer.pin === (selectedPin || desktop.last))?.pin ||
    desktop?.peers[0]?.pin ||
    ''
  useEffect(() => {
    targetPinRef.current = activePin
    setDialogMode('')
    setDialogInput('')
    setAddress('')
    setPreviewUrl('')
    setPreviewTransferId('')
  }, [activePin])
  useEffect(() => {
    if (
      dialogMode === 'preview' &&
      !desktop?.jobs.some((transfer) => transfer.id === previewTransferId && transfer.available)
    ) {
      setDialogMode('')
      setPreviewUrl('')
    }
  }, [desktop, previewTransferId, dialogMode])
  const fileInput = useRef<HTMLInputElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const refreshState = async () => {
    const sequence = ++stateRequest.current
    const state = (await callDesktop('state')) as DesktopState
    if (sequence !== stateRequest.current) return
    setDesktop(state)
    document.documentElement.classList.toggle('mica', native && state.windows)
    setInvite((previous) => (previous?.host === state.host ? previous : undefined))
    if (state.pending.length || state.control?.status === 'pending') {
      setDialogMode('')
      setInvite(undefined)
    }
  }
  const reportError = (cause: unknown) =>
    setError(statusLabel(cause instanceof Error ? cause.message : String(cause)))
  async function runAction(operation: () => Promise<unknown>) {
    try {
      setError('')
      await operation()
      if (loggedIn) await refreshState()
    } catch (cause) {
      reportError(cause)
    }
  }
  const dispatchAction = (action: string, payload: CommandPayload = {}) =>
    runAction(() => callDesktop(action, payload))
  useEffect(() => {
    if (!native) return
    const listeners = [
      listen<DropPoint | null>(
        'bridge-drag',
        ({ payload }) => {
          const targetPin = payload ? deviceAtPoint(payload) : ''
          setDragTargetPin(targetPin)
          setIsDragging(!!payload && !targetPin)
        },
        windowEvents,
      ),
      listen<{ batch: number; names: string[]; x: number; y: number }>(
        'bridge-drop',
        ({ payload }) => {
          const targetPin = deviceAtPoint(payload)
          if (targetPin) setSelectedPin(targetPin)
          setDropBatch(payload)
          setTab('devices')
          if (!payload.names.length) setError(translate('Select up to 128 regular files.'))
        },
        windowEvents,
      ),
      listen(
        'bridge-send',
        () => {
          setTab('devices')
          setDialogMode('')
          setDropBatch(undefined)
          document.querySelector<HTMLButtonElement>('.drop')?.focus()
        },
        windowEvents,
      ),
    ]
    return () => {
      for (const listener of listeners) void listener.then((unsubscribe) => unsubscribe())
    }
  }, [])
  useEffect(() => {
    if (!loggedIn) return
    const refresh = () =>
      refreshState().catch((cause) => {
        if (!native && cause.message === 'DENIED') {
          sessionStorage.clear()
          setLoggedIn(false)
        }
        reportError(cause)
      })
    refresh()
    const timer = setInterval(refresh, 1200)
    return () => clearInterval(timer)
  }, [loggedIn])
  useEffect(() => {
    document.documentElement.lang = isEnglish ? 'en' : 'tr'
  }, [isEnglish])
  useEffect(() => {
    if (dialogMode) {
      modal.current?.showModal()
    } else modal.current?.close()
  }, [dialogMode])
  function switchDialog(nextMode: string) {
    setDialogInput('')
    setInvite(undefined)
    setError('')
    setDialogMode(nextMode)
  }
  const toggleLanguage = () => {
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
          onSubmit={(event) => {
            event.preventDefault()
            runAction(async () => {
              session = (await postToDesktop('/login', JSON.stringify({ code }))).key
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
            onChange={(event) => setCode(event.target.value)}
          />
          <button className="primary">
            {translate('Continue')}
            <ChevronRight />
          </button>
          <button type="button" onClick={toggleLanguage}>
            <Languages />
            {english ? 'Türkçe' : 'English'}
          </button>
          {alert}
        </form>
      </div>
    )
  if (!desktop) return <div className="center">{alert || translate('Connecting…')}</div>
  const device =
    desktop.peers.find((deviceInfo) => deviceInfo.pin === (selectedPin || desktop.last)) ||
    desktop.peers[0]
  const targetPin = device?.pin
  const isOnline = (deviceInfo: PairedDevice) => Date.now() - deviceInfo.seen < 10500
  const previewJob = desktop.jobs.find((item) => item.id === previewTransferId && item.available)
  const sourceDevice = desktop.peers.find((peer) => peer.pin === previewJob?.pin)
  const canOpenLink =
    !!sourceDevice && isOnline(sourceDevice) && sourceDevice.permissions.includes('link')
  const loopbackOnly = desktop.host === '127.0.0.1'
  const activeSection = sections[tab]
  const recentActivity = new Map<string, number>()
  for (const transfer of desktop.jobs) {
    const lastUsed = recentActivity.get(transfer.pin) || 0
    recentActivity.set(transfer.pin, Math.max(lastUsed, transfer.touched))
  }
  const recipients = mini
    ? [...desktop.peers].sort(
        (first, second) =>
          (recentActivity.get(second.pin) || 0) - (recentActivity.get(first.pin) || 0),
      )
    : desktop.peers
  const hasPermission = (kind: string) => device?.permissions.includes(kind)
  const sendFiles = async (filesToSend: File[], kind = 'file', recipient = device) =>
    runAction(async () => {
      if (!recipient?.permissions.includes(kind)) throw Error('DENIED')
      setBusy(true)
      try {
        for (const file of filesToSend)
          if (native) {
            if (file.type.startsWith('image/') || /\.png$/i.test(file.name)) throw Error('INVALID')
            await callDesktop('text', { pin: recipient.pin, kind, text: await file.text() })
          } else
            await postToDesktop('/upload', file, {
              'X-Peer': recipient.pin,
              'X-Kind': kind,
              'X-Name': encodeURIComponent(file.name),
            })
        switchDialog('')
      } finally {
        setBusy(false)
      }
    })
  const pickFiles = () =>
    native ? dispatchAction('pick', { pin: targetPin }) : fileInput.current?.click()
  const controlTransfer = (transfer: Transfer, operation: string) =>
    dispatchAction('transfer', { id: transfer.id, operation })
  const filteredJobs = desktop.jobs.filter((transfer) => {
    const peerName = desktop.peers.find((peer) => peer.pin === transfer.pin)?.name ?? ''
    return (
      (filter === 'all' ||
        filter === transfer.dir ||
        (filter === 'active' && !isTerminal(transfer))) &&
      (transfer.name + ' ' + peerName)
        .toLocaleLowerCase(english ? 'en' : 'tr')
        .includes(query.trim().toLocaleLowerCase(english ? 'en' : 'tr'))
    )
  })
  const renderTransfers = (jobs: Transfer[]) =>
    jobs.length ? (
      jobs.map((transfer) => (
        <div
          key={transfer.id}
          className={
            'row transfer-row ' +
            (!isTerminal(transfer) && transfer.status !== 'pending' ? 'in-flight' : '')
          }
        >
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
              aria-expanded={expandedTransferId === transfer.id}
              onClick={() =>
                setExpandedTransferId(expandedTransferId === transfer.id ? '' : transfer.id)
              }
            >
              {transfer.name}
            </button>
            {expandedTransferId === transfer.id && (
              <small className="expanded">
                {statusLabel(transfer.kind)} · {formatBytes(transfer.offset)} /{' '}
                {formatBytes(transfer.size)} ·{' '}
                {new Date(transfer.touched).toLocaleString(english ? 'en-GB' : 'tr-TR')}
              </small>
            )}
            {transfer.kind === 'file' &&
              transfer.dir === 'in' &&
              transfer.status === 'done' &&
              transfer.available === 1 &&
              desktop.peers.some(
                (peer) => peer.pin === transfer.pin && peer.permissions.includes('file'),
              ) &&
              /\.(txt|csv|json|md|log|xml|ya?ml|js|ts|py|rs|css|png|jpe?g)$/i.test(
                transfer.name,
              ) && <FilePreview transfer={transfer} />}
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
                {transfer.rates && transfer.rates.length > 1 && (
                  <RateGraph rates={transfer.rates} label={translate('Transfer speed')} />
                )}
                <div className="route">
                  <span>
                    {transfer.dir === 'out'
                      ? desktop.name
                      : desktop.peers.find((peer) => peer.pin === transfer.pin)?.name}
                  </span>
                  <ArrowRight />
                  <span>
                    {transfer.dir === 'in'
                      ? desktop.name
                      : desktop.peers.find((peer) => peer.pin === transfer.pin)?.name}
                  </span>
                  <b>{Math.floor((100 * transfer.offset) / transfer.size)}%</b>
                </div>
                <progress aria-label={transfer.name} max={transfer.size} value={transfer.offset} />
                <small>
                  {formatBytes(transfer.offset)} / {formatBytes(transfer.size)}{' '}
                  {transfer.speed > 0 &&
                    ' · ' +
                      formatBytes(transfer.speed) +
                      '/s · ' +
                      translate('Time left') +
                      ' ' +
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
                    if (targetPinRef.current !== targetPin) return
                    setPreviewUrl(response.url)
                    setPreviewTransferId(transfer.id)
                    switchDialog('preview')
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
              <button onClick={() => issueWebTicket('download', transfer.id)}>Web</button>
            )}
        </div>
      ))
    ) : (
      <div className="empty">
        <Inbox />
        {tab === 'transfers' && (filter !== 'all' || query)
          ? translate('No matching transfers.')
          : translate('No transfers yet.')}
      </div>
    )
  const issueWebTicket = (scope: string, id?: string) =>
    runAction(async () => {
      const webAccess = await callDesktop('web', { scope, id })
      setTicket(webAccess.origin + ' · ' + webAccess.ticket)
      setTab('settings')
    })
  const hostInfo = (
    <div className="host">
      <Wifi />
      <div>
        <b>
          {desktop.phone
            ? 'iPhone · Safari'
            : loopbackOnly
              ? translate('This computer only')
              : translate('Available on local network')}
        </b>
        <small>
          {desktop.phone ? desktop.phone.origin : desktop.host + ':' + desktop.port}
        </small>
      </div>
    </div>
  )
  const showNetworkInvite = () =>
    runAction(async () => {
      setBusy(true)
      try {
        if (loopbackOnly) await callDesktop('bind', { host: 'auto' })
        const { invite: pairingInvite } = await callDesktop('invite')
        switchDialog('pair')
        setInvite(pairingInvite)
      } finally {
        setBusy(false)
      }
    })
  const pairSteps = [
    {
      label: translate('Network'),
      hint: translate('Join the same private network on both devices.'),
    },
    {
      label: translate('Scan code'),
      hint: translate('Scan the QR code or paste the invitation on the other device.'),
    },
    {
      label: translate('Confirm'),
      hint: translate('Compare the fingerprints on both screens before approving.'),
    },
  ]
  const addDeviceButton = (
    <button className="primary" onClick={() => switchDialog('pair')}>
      <Plus />
      {device ? translate('Add device') : translate('Connect your first device')}
    </button>
  )
  return (
    <div
      className={
        'layout' +
        (sidebarCollapsed ? ' compact' : '') +
        (mini ? ' mini' : '') +
        (desktop.jobs.some((job) => ['sending', 'receiving'].includes(job.status))
          ? ' flowing'
          : '')
      }
    >
      <aside>
        <Logo />
        <button
          className="fold"
          aria-label={
            sidebarCollapsed ? translate('Expand sidebar') : translate('Collapse sidebar')
          }
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        >
          {sidebarCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
        <nav aria-label={translate('Main menu')}>
          {navigation.map((section) => {
            const { icon: Icon, title } = sections[section]
            return (
              <button
                key={section}
                title={translate(title)}
                aria-label={translate(title)}
                aria-current={tab === section ? 'page' : undefined}
                onClick={() => setTab(section)}
              >
                <Icon />
                <span>{translate(title)}</span>
              </button>
            )
          })}
        </nav>
        {native && (
          <button
            className="open-mini"
            title="Mini Bridge"
            aria-label="Mini Bridge"
            onClick={() => runAction(() => openWindow(true))}
          >
            <PictureInPicture2 />
            <span>Mini Bridge</span>
          </button>
        )}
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
        {mini && (
          <div className="mini-toolbar">
            <strong>Mini Bridge</strong>
            <button
              title={translate('Keep on top')}
              aria-label={translate('Keep on top')}
              aria-pressed={pinned}
              onClick={() =>
                runAction(async () => {
                  await invoke('pin_mini', { pinned: !pinned })
                  setPinned(!pinned)
                })
              }
            >
              <Pin />
            </button>
            <button
              aria-label={translate('Open Bridge')}
              title={translate('Open Bridge')}
              onClick={() => runAction(() => openWindow(false))}
            >
              <AppWindow />
            </button>
          </div>
        )}
        {mini && !device && (
          <button className="primary" onClick={() => runAction(() => openWindow(false))}>
            {translate('Connect your first device')}
          </button>
        )}
        <header key={tab}>
          <div>
            <h1>{translate(activeSection.title)}</h1>
            <small className="subtitle">{translate(activeSection.subtitle)}</small>
          </div>
          {tab === 'devices' && !mini && !desktop.phone && (
            <button onClick={() => setTab('phone')}>
              <Smartphone />
              {translate('Connect iPhone')}
            </button>
          )}
          {tab === 'devices' && device && addDeviceButton}
          {tab === 'transfers' && (
            <button onClick={() => dispatchAction('openFolder')}>
              <FolderOpen />
              {translate('Inbox')}
            </button>
          )}
        </header>
        {!dialogMode && alert}
        {!mini && tab === 'phone' && (
          <PhonePanel
            key={desktop.phone?.id || 'idle'}
            english={isEnglish}
            state={desktop.phone}
            addresses={desktop.addresses}
            preferred={desktop.suggestedHost}
            native={native}
            run={runAction}
            call={callDesktop}
            upload={(file, id) =>
              postToDesktop('/upload', file, {
                'X-Peer': id,
                'X-Kind': 'file',
                'X-Name': encodeURIComponent(file.name),
              })
            }
          />
        )}
        {!mini && tab !== 'phone' && desktop.phone && (
          <div className="session-bar">
            <Smartphone />
            <span>
              iPhone ·{' '}
              {desktop.phone.phase === 'connected'
                ? translate('Connected')
                : translate('Pairing request')}
            </span>
            <button onClick={() => setTab('phone')}>{translate('View session')}</button>
            <button
              className="danger"
              onClick={() =>
                dispatchAction('phone', {
                  op: 'stop',
                  session: desktop.phone?.id,
                })
              }
            >
              {translate('Disconnect')}
            </button>
          </div>
        )}
        <TransferNotice
          jobs={desktop.jobs}
          destination={(pin) => desktop.peers.find((peer) => peer.pin === pin)?.name || ''}
          describe={(job) =>
            job.status === 'pending'
              ? translate('Incoming request')
              : job.status === 'failed'
                ? translate('Transfer interrupted')
                : job.dir === 'in'
                  ? translate('Transfer received')
                  : translate('Transfer sent')
          }
          open={() => {
            if (mini) {
              void openWindow(false)
              return
            }
            setFilter('all')
            setQuery('')
            setTab('transfers')
          }}
          closeLabel={translate('Dismiss notification')}
        />
        {desktop.liveClipboard && (
          <div className="session-bar">
            <Clipboard />
            <span>
              {translate('Sharing clipboard')} ·{' '}
              {desktop.peers.find((peer) => peer.pin === desktop.liveClipboard?.pin)?.name} ·{' '}
              {Math.max(0, Math.ceil((desktop.liveClipboard.expires - Date.now()) / 60000))} min
            </span>
            <button onClick={() => dispatchAction('liveClipboard', { value: false })}>
              {translate('Stop sharing')}
            </button>
          </div>
        )}
        {desktop.shellSelection && (
          <section className="selection">
            <h2>{translate('Send with Bridge')}</h2>
            <code>{desktop.shellSelection.file}</code>
            {device && (
              <label>
                {translate('Destination')}
                <select value={targetPin} onChange={(event) => setSelectedPin(event.target.value)}>
                  {desktop.peers.map((peer) => (
                    <option key={peer.pin} value={peer.pin}>
                      {peer.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="primary"
              disabled={!hasPermission('file')}
              onClick={() =>
                dispatchAction('shellSelection', {
                  id: desktop.shellSelection?.id,
                  pin: targetPin,
                  accept: true,
                })
              }
            >
              {translate('Send')}
            </button>
            <button
              onClick={() =>
                dispatchAction('shellSelection', { id: desktop.shellSelection?.id, accept: false })
              }
            >
              {translate('Cancel')}
            </button>
          </section>
        )}
        {desktop.pending.map((pairRequest) => (
          <section key={pairRequest.id}>
            <h2>
              {translate('Pairing request')} · {pairRequest.name}
            </h2>
            <code>{pairRequest.pin}</code>
            <p>{translate('Compare fingerprints. Accepting allows file requests.')}</p>
            <button
              className="primary"
              onClick={() => {
                switchDialog('')
                dispatchAction('approve', { id: pairRequest.id, accept: true })
              }}
            >
              {translate('Approve')}
            </button>
            <button
              onClick={() => dispatchAction('approve', { id: pairRequest.id, accept: false })}
            >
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
        {tab === 'devices' &&
          (!device ? (
            <div className="intro">
              <PairArtwork />
              <div className="guide" role="group" aria-label={translate('Setup guide')}>
                {pairSteps.map(({ label }, stepIndex) => (
                  <button
                    key={stepIndex}
                    aria-pressed={stepIndex === setupStep}
                    onClick={() => setSetupStep(stepIndex)}
                  >
                    <span>{stepIndex + 1}</span>
                    {label}
                  </button>
                ))}
              </div>
              <h2>{translate('Connect your devices')}</h2>
              <p aria-live="polite">{pairSteps[setupStep].hint}</p>
              {!desktop.web && (!loopbackOnly || desktop.suggestedHost !== '127.0.0.1') && (
                <button className="primary" disabled={busy} onClick={showNetworkInvite}>
                  <ScanLine />
                  {loopbackOnly
                    ? translate('Use local network and show QR')
                    : translate('Show pairing QR')}
                </button>
              )}
              {loopbackOnly && desktop.suggestedHost === '127.0.0.1' && (
                <small>
                  {translate('Select a private network interface before connecting your phone.')}
                </small>
              )}
              {addDeviceButton}
              {loopbackOnly && desktop.suggestedHost === '127.0.0.1' && (
                <button onClick={() => setTab('settings')}>
                  {translate('Set up local network')}
                  <ChevronRight />
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="device-card">
                <div className="peer-strip" role="group" aria-label={translate('Target')}>
                  {recipients.map((peer) => (
                    <button
                      key={peer.pin}
                      className={'peer' + (dragTargetPin === peer.pin ? ' over' : '')}
                      data-peer={peer.pin}
                      aria-pressed={targetPin === peer.pin}
                      title={peer.name + ' · ' + peer.pin.slice(0, 8)}
                      onClick={() => setSelectedPin(peer.pin)}
                      onDragOver={(event) => {
                        event.preventDefault()
                        setDragTargetPin(peer.pin)
                      }}
                      onDragLeave={() => setDragTargetPin('')}
                      onDrop={(event) => {
                        event.preventDefault()
                        setDragTargetPin('')
                        setSelectedPin(peer.pin)
                        if (!native && !busy)
                          void sendFiles(Array.from(event.dataTransfer.files), 'file', peer)
                      }}
                    >
                      <DevicePortrait
                        name={peer.name}
                        online={isOnline(peer)}
                        mobile={!peer.port}
                      />
                      <span className="peer-copy">
                        <b>{peer.name}</b>
                        <span className={isOnline(peer) ? 'online' : 'offline'}>
                          {isOnline(peer) ? translate('Connected') : translate('Offline')}
                        </span>
                        {desktop.peers.some(
                          (other) => other.pin !== peer.pin && other.name === peer.name,
                        ) && <small>{peer.pin.slice(0, 8)}</small>}
                      </span>
                      {targetPin === peer.pin && <Check className="selected-mark" />}
                    </button>
                  ))}
                </div>
                <div className="row target-row">
                  <div className="grow">
                    <small>{device.permissions.map(statusLabel).join(' · ') || '—'}</small>
                  </div>
                  {device.remoteGrants.some((permission) =>
                    ['media', 'presentation'].includes(permission),
                  ) && (
                    <button onClick={() => switchDialog('playback')}>
                      <PlayCircle />
                      {statusLabel('playback')}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setConfirmation('')
                      switchDialog('permissions')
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
                            setDropBatch(undefined)
                          }
                        })
                      }
                    >
                      {translate('Send')}
                    </button>
                    <button onClick={() => setDropBatch(undefined)}>{translate('Cancel')}</button>
                  </section>
                )}
                <input
                  type="file"
                  multiple
                  ref={fileInput}
                  hidden
                  onChange={(event) => {
                    sendFiles(Array.from(event.target.files || []))
                    event.target.value = ''
                  }}
                />
                <button
                  className={'drop ' + (isDragging ? 'drag' : '')}
                  onClick={pickFiles}
                  disabled={busy || !hasPermission('file')}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setIsDragging(true)
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(event) => {
                    event.preventDefault()
                    setIsDragging(false)
                    if (!native) sendFiles(Array.from(event.dataTransfer.files))
                  }}
                >
                  <FolderArtwork />
                  <span className="drop-copy">
                    <strong>
                      {isDragging
                        ? translate('Release to share with') + ' ' + device.name
                        : busy
                          ? translate('Preparing…')
                          : translate('Drop files here')}
                    </strong>
                    <span className="drop-to">
                      {translate('Destination')} · {device.name}
                    </span>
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
                    onClick={() =>
                      switchDialog(hasPermission('clipboard') ? 'clipboard' : 'permissions')
                    }
                  >
                    <Clipboard />
                    {translate('Send to clipboard')}
                    {!hasPermission('clipboard') && <LockKeyhole />}
                  </button>
                  <button
                    aria-label={translate('Send link')}
                    title={!hasPermission('link') ? translate('Enable link access') : undefined}
                    onClick={() => switchDialog(hasPermission('link') ? 'link' : 'permissions')}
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
        {((tab === 'devices' && device) || tab === 'transfers') && (
          <>
            <div className="bar">
              <h2>{tab === 'devices' ? translate('Recent transfers') : translate('Activity')}</h2>
              {tab === 'devices' && !mini && (
                <button onClick={() => setTab('transfers')}>
                  {translate('View all')}
                  <ChevronRight />
                </button>
              )}
            </div>
            {tab === 'transfers' && (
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
              {renderTransfers(
                tab === 'devices'
                  ? desktop.jobs.filter(
                      (transfer, transferIndex) =>
                        transferIndex < (mini ? 1 : 5) || !isTerminal(transfer),
                    )
                  : filteredJobs,
              )}
            </div>
          </>
        )}
        {tab === 'sync' && (
          <>
            {device?.permissions.includes('folder') ? (
              <div className="panel sync-panel">
                <FolderSyncPanel
                  key={(targetPin || '') + (device?.share?.rev || '')}
                  device={device}
                  runAction={runAction}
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
                    setTab('devices')
                    switchDialog(device ? 'permissions' : 'pair')
                  }}
                >
                  {device ? translate('Permissions') : translate('Connect device')}
                </button>
              </section>
            )}
            <RecoveryPanel
              translate={translate}
              callDesktop={callDesktop}
              runAction={runAction}
              native={native}
            />
          </>
        )}
        {tab === 'settings' && (
          <div className="panel settings">
            <h2>{translate('This computer')}</h2>
            {hostInfo}
            <h3>{translate('Network interface')}</h3>
            {desktop.web ? (
              <p>{translate('Quit Bridge and relaunch on your chosen network address.')}</p>
            ) : (
              <>
                <select
                  aria-label={translate('Network interface')}
                  value={desktop.nextHost}
                  onChange={(event) => dispatchAction('bind', { host: event.target.value })}
                >
                  <option value="auto">
                    {translate('Automatic')} · {desktop.suggestedHost}
                  </option>
                  {desktop.addresses.map((host) => (
                    <option key={host} value={host}>
                      {host === '127.0.0.1' ? translate('This computer only') : host}
                    </option>
                  ))}
                </select>
                <small>
                  {translate(
                    'Automatic follows your private network. Only use it on trusted networks.',
                  )}
                </small>
              </>
            )}
            <h3>{translate('Appearance')}</h3>
            <div className="theme-options">
              {(['system', 'light', 'dark'] as const).map((mode) => (
                <button key={mode} aria-pressed={theme === mode} onClick={() => setTheme(mode)}>
                  {mode === 'system'
                    ? translate('System')
                    : mode === 'dark'
                      ? translate('Dark')
                      : translate('Light')}
                </button>
              ))}
            </div>
            <h3>{translate('Accent color')}</h3>
            <div className="swatches">
              {accents.map((color) => (
                <button
                  className={'swatch ' + color}
                  key={color}
                  aria-label={translate(color)}
                  title={translate(color)}
                  aria-pressed={accent === color}
                  onClick={() => setAccent(color)}
                >
                  {accent === color && <Check />}
                </button>
              ))}
            </div>
            {native && (
              <>
                <h3>Mini Bridge</h3>
                <small>
                  {desktop.miniShortcut
                    ? navigator.platform.includes('Mac')
                      ? '⌘ + ⌥ + B'
                      : 'Ctrl + Alt + B'
                    : translate('Shortcut unavailable. Use the tray menu.')}
                </small>
              </>
            )}
            {desktop.windows && (
              <>
                <h3>Windows</h3>
                <label>
                  <input
                    type="checkbox"
                    checked={desktop.explorer}
                    onChange={(event) =>
                      dispatchAction('explorer', { value: event.target.checked })
                    }
                  />
                  {translate('Show Send with Bridge in Explorer')}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={desktop.notifications}
                    onChange={(event) =>
                      dispatchAction('notifications', { value: event.target.checked })
                    }
                  />
                  {translate('Show incoming file requests on the desktop')}
                </label>
                {desktop.update && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        disabled={desktop.update.status === 'unconfigured'}
                        checked={desktop.update.enabled}
                        onChange={(event) =>
                          dispatchAction('updates', { value: event.target.checked })
                        }
                      />
                      {translate('Download signed updates automatically')}
                    </label>
                    <small>
                      {desktop.update.status === 'unconfigured'
                        ? translate('No update key in this build.')
                        : desktop.update.status === 'checking'
                          ? translate('Checking for updates…')
                          : desktop.update.status === 'failed'
                            ? translate('Update check failed.')
                            : desktop.update.status === 'current'
                              ? translate('Up to date')
                              : desktop.update.version}
                    </small>
                    {desktop.update.status === 'ready' && (
                      <button onClick={() => dispatchAction('installUpdate')}>
                        {translate('Quit and install update')}
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            <h3>{translate('Received files')}</h3>
            <code>{desktop.inbox}</code>
            <h3>{translate('Certificate fingerprint')}</h3>
            <code>{desktop.pin}</code>
            <button onClick={toggleLanguage}>
              <Languages />
              {english ? 'Türkçe' : 'English'}
            </button>
            {native && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.tray}
                    onChange={(event) => dispatchAction('tray', { value: event.target.checked })}
                  />
                  {translate('Minimize to tray')}
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!desktop.startup}
                    onChange={(event) => dispatchAction('startup', { value: event.target.checked })}
                  />
                  {translate('Launch on login')}
                </label>
              </>
            )}
            <h3>Web · {translate('Shortcuts')}</h3>
            {desktop.web ? (
              <>
                <button onClick={() => issueWebTicket('upload')}>Web</button>
                <button onClick={() => issueWebTicket('shortcut')}>{translate('Shortcut')}</button>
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
      <dialog ref={modal} onCancel={() => switchDialog('')}>
        <div className="bar">
          <h2>
            {dialogMode === 'pair'
              ? translate('Connect device')
              : dialogMode === 'permissions'
                ? device?.name
                : statusLabel(dialogMode === 'preview' ? 'link' : dialogMode)}
          </h2>
          <button onClick={() => switchDialog('')} aria-label={translate('Close')}>
            <X />
          </button>
        </div>
        {alert}
        {dialogMode === 'pair' && (
          <>
            {loopbackOnly && (
              <p>{translate('Local test only. Choose a LAN address in Settings for phones.')}</p>
            )}
            {loopbackOnly && !invite && !desktop.web && desktop.suggestedHost !== '127.0.0.1' && (
              <button disabled={busy} onClick={showNetworkInvite}>
                {translate('Use local network and show QR')}
              </button>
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
                  onFocus={(event) => event.target.select()}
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
                  <small key={deviceInfo.label + deviceInfo.host + deviceInfo.port}>
                    {deviceInfo.label} · {deviceInfo.host}:{deviceInfo.port}
                  </small>
                ))}
              </>
            )}
            <h3>{translate('Connect manually')}</h3>
            <textarea
              placeholder={translate('Paste the invitation from the other device')}
              value={dialogInput}
              onChange={(event) => setDialogInput(event.target.value)}
            />
            <button
              disabled={!dialogInput || busy}
              onClick={() =>
                runAction(async () => {
                  setBusy(true)
                  try {
                    let pairingInvite
                    try {
                      pairingInvite = JSON.parse(dialogInput)
                    } catch {
                      throw Error('INVALID')
                    }
                    setSelectedPin((await callDesktop('pair', { invite: pairingInvite })).pin)
                    switchDialog('')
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
        {dialogMode === 'playback' && device && <RemotePanel device={device} key={device.pin} />}
        {dialogMode === 'permissions' && device && (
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
                  onChange={(event) => setAddress(event.target.value)}
                />
                <button
                  onClick={() =>
                    runAction(async () => {
                      const [host, port] = address.trim().split(':')
                      await callDesktop('refresh', {
                        pin: targetPin,
                        address: address ? { host, port: Number(port) } : undefined,
                      })
                      switchDialog('')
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
                    onChange={(event) =>
                      dispatchAction('autoAccept', {
                        pin: targetPin,
                        enabled: event.target.checked,
                      })
                    }
                  />
                  {translate('Automatically accept files from this device')}
                </label>
                <small>{desktop.inbox}</small>
              </>
            )}
            {desktop.windows && device.port && hasPermission('clipboard') && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={desktop.liveClipboard?.pin === targetPin}
                    onChange={(event) =>
                      dispatchAction('liveClipboard', {
                        pin: targetPin,
                        value: event.target.checked,
                      })
                    }
                  />
                  {translate('Share new copies for 15 minutes')}
                </label>
                <small>
                  {translate(
                    'Enable on both Windows computers. Text and images replace the other clipboard. Avoid copying secrets.',
                  )}
                </small>
              </>
            )}
            {protocol.permissions.map((permission) => (
              <label key={permission}>
                <input
                  type="checkbox"
                  checked={hasPermission(permission)}
                  onChange={(event) =>
                    dispatchAction('permissions', {
                      pin: targetPin,
                      list: event.target.checked
                        ? [...device.permissions, permission]
                        : device.permissions.filter(
                            (grantedPermission) => grantedPermission !== permission,
                          ),
                    })
                  }
                />
                {statusLabel(permission)}
                {permission === 'presenter' && (
                  <small>
                    {translate(
                      'Share the current and next slides and private notes only with trusted presenters.',
                    )}
                  </small>
                )}
              </label>
            ))}
            {device.port &&
              (isOnline(device) && device.remoteGrants.includes('monitor') ? (
                <SystemMonitor key={targetPin} pin={targetPin} />
              ) : (
                <small>{translate('Offline or monitoring permission required')}</small>
              ))}
            <button
              className="danger"
              onClick={() =>
                confirmation === targetPin
                  ? runAction(async () => {
                      await callDesktop('forget', { pin: targetPin })
                      switchDialog('')
                    })
                  : setConfirmation(targetPin)
              }
            >
              {confirmation === targetPin
                ? translate('Revoke access now')
                : translate('Forget device')}
            </button>
          </>
        )}
        {['clipboard', 'link'].includes(dialogMode) && (
          <>
            <p>
              {translate('Destination')} · <strong>{device?.name}</strong>
            </p>
            {dialogMode === 'clipboard' && (
              <>
                <input
                  hidden
                  type="file"
                  accept="image/png"
                  ref={imageInput}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void sendFiles([file], 'clipboard')
                  }}
                />
                <button
                  disabled={busy}
                  onClick={() =>
                    native
                      ? runAction(async () => {
                          await callDesktop('pick', { pin: targetPin, kind: 'clipboard' })
                          switchDialog('')
                        })
                      : imageInput.current?.click()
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
              aria-label={statusLabel(dialogMode)}
              value={dialogInput}
              onChange={(event) => setDialogInput(event.target.value)}
            />
            <button
              className="primary"
              disabled={!dialogInput || busy}
              onClick={() => sendFiles([new File([dialogInput], dialogMode + '.txt')], dialogMode)}
            >
              <FileUp />
              {translate('Send')}
            </button>
          </>
        )}
        {dialogMode === 'preview' && previewUrl && (
          <>
            <h3>{new URL(previewUrl).hostname}</h3>
            <code>{previewUrl}</code>
            {previewUrl.startsWith('http:') && <p>HTTP · {translate('Unencrypted')}</p>}
            {!canOpenLink && (
              <p role="status">
                {translate('Source device offline. You can still copy the link.')}
              </p>
            )}
            <button
              disabled={!canOpenLink}
              onClick={() => {
                dispatchAction('openLink', { id: previewTransferId, pin: previewJob?.pin })
                switchDialog('')
              }}
            >
              {translate('Open')}
            </button>
            <button
              onClick={() => {
                dispatchAction('copy', { id: previewTransferId, pin: previewJob?.pin })
                switchDialog('')
              }}
            >
              {translate('Copy')}
            </button>
            <button
              className="danger"
              onClick={() => {
                dispatchAction('discard', { id: previewTransferId, pin: previewJob?.pin })
                switchDialog('')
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
