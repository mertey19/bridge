import React, { useState } from 'react'
import { ArchiveRestore, FolderOpen, History } from 'lucide-react'

import type turkish from './tr.json'

type Backup = { id: string; root: string; name: string; time: number; state: string }
type RecoveryPanelProps = {
  translate: (message: keyof typeof turkish) => string
  runAction: (operation: () => Promise<unknown>) => Promise<void>
  callDesktop: (action: string, data?: Record<string, unknown>) => Promise<Record<string, any>>
  native: boolean
}

export function RecoveryPanel({ translate, runAction, callDesktop, native }: RecoveryPanelProps) {
  const [records, setRecords] = useState<Backup[]>([])
  const [message, setMessage] = useState('')
  const [folder, setFolder] = useState('')
  const [backups, setBackups] = useState<string[]>([])
  const [selectedBackup, setSelectedBackup] = useState('')
  const [saveAs, setSaveAs] = useState('')
  const [busy, setBusy] = useState(false)
  const refreshRecords = async () =>
    setRecords((await callDesktop('recovery', { op: 'list' })).items)
  const runRecovery = (operation: string, options: Record<string, unknown> = {}) =>
    runAction(async () => {
      if (busy) return
      setBusy(true)
      setMessage('')
      try {
        const result = await callDesktop('recovery', { op: operation, ...options })
        if (operation === 'inspect' && !options.name) {
          setBackups(result.items)
          if (!result.items.length) setMessage(translate('No untracked backups.'))
        } else if (result.sha) setMessage(result.size + ' B · SHA-256 ' + result.sha)
        else setMessage(result.items.join(', '))
        await refreshRecords()
      } finally {
        setBusy(false)
      }
    })
  return (
    <details
      className="panel recovery"
      onToggle={(event) => {
        if (event.currentTarget.open) void runAction(refreshRecords)
      }}
    >
      <summary>
        <History />
        {translate('Local recovery')}
      </summary>
      <p>
        {translate(
          'Restore local versions even after disconnecting or forgetting a device. Existing files are kept.',
        )}
      </p>
      {records.length === 0 && <small>{translate('No recorded backups.')}</small>}
      {records.map((record) => (
        <div className="row backup" key={record.id}>
          <ArchiveRestore />
          <div className="grow">
            <strong>{record.name}</strong>
            <small>
              {new Date(record.time).toLocaleString(
                document.documentElement.lang === 'tr' ? 'tr-TR' : 'en-GB',
              )}{' '}
              · {record.root}
            </small>
            {record.state !== 'ready' && <small>{translate('Verify folder or contents.')}</small>}
          </div>
          <button disabled={busy} onClick={() => runRecovery('restore', { id: record.id })}>
            {translate('Restore')}
          </button>
          {native && (
            <button
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  const { dir: selectedFolder } = await callDesktop('folderPick')
                  if (selectedFolder)
                    await runRecovery('restore', { id: record.id, folder: selectedFolder })
                })
              }
            >
              {translate('Locate folder')}
            </button>
          )}
        </div>
      ))}
      <details>
        <summary>
          <FolderOpen />
          {translate('Inspect an untracked backup')}
        </summary>
        <input
          aria-label={translate('Backup directory')}
          value={folder}
          onChange={(event) => {
            setFolder(event.target.value)
            setBackups([])
            setSelectedBackup('')
            setMessage('')
          }}
        />
        <button disabled={busy || !folder} onClick={() => runRecovery('inspect', { folder })}>
          {translate('Find backups')}
        </button>
        {backups.map((name) => (
          <button
            key={name}
            disabled={busy}
            onClick={() => {
              setSelectedBackup(name)
              setSaveAs('')
              void runRecovery('inspect', { folder, name })
            }}
          >
            {name}
          </button>
        ))}
        {selectedBackup && (
          <>
            <input
              placeholder={translate('New filename')}
              value={saveAs}
              onChange={(event) => setSaveAs(event.target.value)}
            />
            <button
              disabled={busy || !saveAs}
              onClick={() => runRecovery('inspect', { folder, name: selectedBackup, saveAs })}
            >
              {translate('Save as')}
            </button>
          </>
        )}
      </details>
      <p role="status">{message}</p>
    </details>
  )
}
