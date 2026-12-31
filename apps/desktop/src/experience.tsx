import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, ArrowDownToLine, CircleAlert, X } from 'lucide-react'

export function DevicePortrait({
  name,
  online,
  mobile,
}: {
  name: string
  online: boolean
  mobile: boolean
}) {
  const id = useId()
  const laptop = /macbook|laptop|notebook/i.test(name)
  const tablet = /ipad|tablet|galaxy tab/i.test(name)
  const phone = !tablet && (mobile || /iphone|phone|android|pixel|galaxy/i.test(name))
  const width = phone ? 25 : tablet ? 36 : 53
  const height = phone ? 47 : tablet ? 44 : 32
  const left = (64 - width) / 2
  const top = phone ? 8 : tablet ? 10 : 12
  return (
    <span className={'portrait ' + (online ? 'linked' : '')}>
      <svg aria-hidden="true" viewBox="0 0 64 64">
        <defs>
          <linearGradient id={id + 'display'} x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#89e3fb" />
            <stop offset=".47" stopColor="#478bf9" />
            <stop offset="1" stopColor="#2435bd" />
          </linearGradient>
          <clipPath id={id + 'glass'}>
            <rect
              x={left + 2}
              y={top + 2}
              width={width - 4}
              height={height - 4}
              rx={phone ? 4 : 2}
            />
          </clipPath>
        </defs>
        <ellipse cx="33" cy="57" rx={width / 2} ry="3.5" fill="#133a79" opacity=".13" />
        <g transform="matrix(.95 -.09 0 1 1 3)">
          {laptop && <path d="M4 44H60L64 49Q63 51 59 51H5Q0 51 0 49Z" fill="#8fa8cb" />}
          {!phone && !tablet && !laptop && (
            <path d="M28 43h8l1 7 7 2v2H20v-2l7-2z" fill="#8099bc" />
          )}
          <rect
            x={left + 2.5}
            y={top + 1.4}
            width={width}
            height={height}
            rx={phone ? 6 : 4}
            fill="#748cbb"
          />
          <rect
            x={left}
            y={top}
            width={width}
            height={height}
            rx={phone ? 6 : 4}
            fill="#11254b"
            stroke="#6587af"
            strokeWidth=".8"
          />
          <g clipPath={'url(#' + id + 'glass)'}>
            <path fill={'url(#' + id + 'display)'} d="M0 0h64v64H0z" />
            <path d="M1 46Q10 20 34 31T64 5V63H0Z" fill="#98edff" opacity=".64" />
            <path d="M0 50Q25 46 37 32T66 23V64H0Z" fill="#315ce4" />
            <path d="M0 64Q9 46 31 41T66 29V64Z" fill="#1b42ad" />
          </g>
          {phone && <rect x="27" y="11" width="10" height="2.5" rx="1.25" fill="#10224c" />}
        </g>
      </svg>
    </span>
  )
}

export function RateGraph({ rates, label }: { rates: number[]; label: string }) {
  const peak = Math.max(1, ...rates)
  const points = rates
    .map((rate, sampleIndex) =>
      [(100 * sampleIndex) / (rates.length - 1), 27 - (25 * rate) / peak].join(','),
    )
    .join(' ')
  return (
    <svg
      role="img"
      aria-label={label}
      className="rate-graph"
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
    >
      <polygon points={'0,30 ' + points + ' 100,30'} fill="currentColor" opacity=".12" />
      <polyline
        points={points}
        vectorEffect="non-scaling-stroke"
        strokeWidth="2"
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
      />
    </svg>
  )
}

type TransferEvent = {
  name: string
  pin: string
  id: string
  status: string
  dir: string
  kind: string
}
export function TransferNotice({
  jobs,
  describe,
  open,
  destination,
  closeLabel,
}: {
  jobs: TransferEvent[]
  describe: (job: TransferEvent) => string
  open: () => void
  destination: (pin: string) => string
  closeLabel: string
}) {
  const previousStatuses = useRef<Map<string, string> | null>(null)
  const [notice, setNotice] = useState<TransferEvent>()
  useEffect(() => {
    if (previousStatuses.current) {
      const changedTransfer = jobs.find(
        (job) =>
          previousStatuses.current?.get(job.id) !== job.status &&
          ['pending', 'done', 'failed'].includes(job.status),
      )
      if (changedTransfer) setNotice(changedTransfer)
    }
    previousStatuses.current = new Map(jobs.map((job) => [job.id, job.status]))
  }, [jobs])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(undefined), 4500)
    return () => clearTimeout(timeout)
  }, [notice])
  if (!notice || !jobs.some((job) => job.id === notice.id && job.status === notice.status))
    return null
  return (
    <div className="transfer-notice" role="status">
      <button
        onClick={() => {
          setNotice(undefined)
          open()
        }}
      >
        {notice.status === 'failed' ? (
          <CircleAlert />
        ) : notice.status === 'done' ? (
          <CheckCircle2 />
        ) : (
          <ArrowDownToLine />
        )}
        <span>
          {describe(notice)}
          <span className="notice-peer">{destination(notice.pin)}</span>
        </span>
      </button>
      <button aria-label={closeLabel} onClick={() => setNotice(undefined)}>
        <X />
      </button>
    </div>
  )
}
