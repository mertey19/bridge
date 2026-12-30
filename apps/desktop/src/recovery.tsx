import React, { useState } from 'react'
import { ArchiveRestore, FolderOpen, History } from 'lucide-react'

import type turkish from './tr.json'

type Backup = { id: string; root: string; name: string; time: number; state: string }
type Options = {
  t: (message: keyof typeof turkish) => string
  run: (operation: () => Promise<unknown>) => Promise<void>
  call: (action: string, data?: Record<string, unknown>) => Promise<Record<string, any>>
  native: boolean
}

export function RecoveryPanel({ t, run, call, native }: Options) {
  const [items, setItems] = useState<Backup[]>([])
  const [message, setMessage] = useState('')
  const [folder, setFolder] = useState('')
  const [backups, setBackups] = useState<string[]>([])
  const [selected, setSelected] = useState('')
  const [saveAs, setSaveAs] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = async () => setItems((await call('recovery', { op: 'list' })).items)
  const submit = (op: string, extra: Record<string, unknown> = {}) =>
    run(async () => {
      if (busy) return
      setBusy(true)
      setMessage('')
      try {
        const result = await call('recovery', { op, ...extra })
        if (op === 'inspect' && !extra.name) {
          setBackups(result.items)
          if (!result.items.length) setMessage(t('No untracked backups.'))
        } else if (result.sha) setMessage(result.size + ' B · SHA-256 ' + result.sha)
        else setMessage(result.items.join(', '))
        await refresh()
      } finally {
        setBusy(false)
      }
    })
  return (
    <details
      className="panel recovery"
      onToggle={(e) => {
        if (e.currentTarget.open) void run(refresh)
      }}
    >
      <summary>
        <History />
        {t('Local recovery')}
      </summary>
      <p>
        {t(
          'Restore local versions even after disconnecting or forgetting a device. Existing files are kept.',
        )}
      </p>
      {items.length === 0 && <small>{t('No recorded backups.')}</small>}
      {items.map((row) => (
        <div className="row backup" key={row.id}>
          <ArchiveRestore />
          <div className="grow">
            <strong>{row.name}</strong>
            <small>
              {new Date(row.time).toLocaleString(
                document.documentElement.lang === 'tr' ? 'tr-TR' : 'en-GB',
              )}{' '}
              · {row.root}
            </small>
            {row.state !== 'ready' && <small>{t('Verify folder or contents.')}</small>}
          </div>
          <button disabled={busy} onClick={() => submit('restore', { id: row.id })}>
            {t('Restore')}
          </button>
          {native && (
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const { dir } = await call('folderPick')
                  if (dir) await submit('restore', { id: row.id, folder: dir })
                })
              }
            >
              {t('Locate folder')}
            </button>
          )}
        </div>
      ))}
      <details>
        <summary>
          <FolderOpen />
          {t('Inspect an untracked backup')}
        </summary>
        <input
          aria-label={t('Backup directory')}
          value={folder}
          onChange={(e) => {
            setFolder(e.target.value)
            setBackups([])
            setSelected('')
            setMessage('')
          }}
        />
        <button disabled={busy || !folder} onClick={() => submit('inspect', { folder })}>
          {t('Find backups')}
        </button>
        {backups.map((name) => (
          <button
            key={name}
            disabled={busy}
            onClick={() => {
              setSelected(name)
              setSaveAs('')
              void submit('inspect', { folder, name })
            }}
          >
            {name}
          </button>
        ))}
        {selected && (
          <>
            <input
              placeholder={t('New filename')}
              value={saveAs}
              onChange={(e) => setSaveAs(e.target.value)}
            />
            <button
              disabled={busy || !saveAs}
              onClick={() => submit('inspect', { folder, name: selected, saveAs })}
            >
              {t('Save as')}
            </button>
          </>
        )}
      </details>
      <p role="status">{message}</p>
    </details>
  )
}
