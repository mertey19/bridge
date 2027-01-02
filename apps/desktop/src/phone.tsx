import React, { useState, useRef } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  FolderOpen,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react'
import './phone.css'

type SharedFile = { id: string; name: string; size: number }
type Note = { text: string; link?: string }
export type PhoneState = {
  id: string
  phase: 'invite' | 'pending' | 'connected'
  origin: string
  code?: string
  confirmation?: string
  expires: number
  lastSeen: number
  grants: { files: boolean; media: boolean; presentation: boolean }
  incoming: SharedFile[]
  outgoing: SharedFile[]
  received?: Note
  sent?: Note
  saved?: string
}
type Props = {
  state?: PhoneState | null
  addresses: string[]
  preferred: string
  english: boolean
  native: boolean
  run: (task: () => Promise<unknown>) => Promise<void>
  call: (action: string, payload?: Record<string, unknown>) => Promise<unknown>
  upload: (file: File, id: string) => Promise<unknown>
}
export function PhonePanel({
  state,
  addresses,
  preferred,
  english,
  native,
  run,
  call,
  upload,
}: Props) {
  const t = (en: string, tr: string) => (english ? en : tr)
  const [selected, setSelected] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const options = addresses.filter(
    (address) => address !== '127.0.0.1' && !address.startsWith('169.254.'),
  )
  const host = options.includes(selected)
    ? selected
    : options.includes(preferred)
      ? preferred
      : options[0]
  const action = (op: string, fields: Record<string, unknown> = {}) =>
    call('phone', { op, session: state?.id, ...fields })
  function perform(task: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    void run(task).finally(() => setBusy(false))
  }
  const stop = (
    <button className="danger" onClick={() => perform(() => action('stop'))}>
      <X />
      {state?.phase === 'invite'
        ? t('Cancel', 'İptal')
        : state?.phase === 'pending'
          ? t('Decline', 'Reddet')
          : t('Disconnect', 'Bağlantıyı kes')}
    </button>
  )
  const time = state ? Math.max(0, Math.ceil((state.expires - Date.now()) / 1000)) : 0
  const help = (
    <div className="phone-help">
      <h3>{t('On your iPhone', 'iPhone’da')}</h3>
      <ol>
        <li>
          {t(
            'Join the same home network as this computer. Ethernet on the PC is fine.',
            'Bu bilgisayarla aynı ev ağına bağlan. Bilgisayarda Ethernet kullanabilirsin.',
          )}
        </li>
        <li>
          {t(
            'Scan the QR code with Camera and open the link in Safari. Allow local network access if asked.',
            'Kamera ile QR kodunu okut ve bağlantıyı Safari’de aç. İstenirse yerel ağ erişimine izin ver.',
          )}
        </li>
        <li>
          {t(
            'Check the six digits on both screens before approving.',
            'Onaylamadan önce iki ekrandaki altı haneyi karşılaştır.',
          )}
        </li>
      </ol>
      <div className="phone-hint">
        <ShieldCheck />
        <span>
          {t('Use a trusted home network only.', 'Yalnızca güvendiğin ev ağında kullan.')}{' '}
          {t(
            'Messages and files are encrypted. Without HTTPS the local page itself can be changed by an attacker on the network.',
            'Mesajlar ve dosyalar şifrelenir. HTTPS yoksa ağdaki bir saldırgan yerel sayfayı değiştirebilir.',
          )}
        </span>
      </div>
    </div>
  )
  if (!state)
    return (
      <div className="phone-columns">
        <section className="phone-box phone-start">
          <div className="phone-mark">
            <Smartphone />
            <Wifi />
          </div>
          <h2>{t('Connect with Safari', 'Safari ile bağlan')}</h2>
          <p>
            {t(
              'Send files, share links and control your slides without installing an app.',
              'Uygulama kurmadan dosya gönder, bağlantı paylaş ve slaytlarını yönet.',
            )}
          </p>
          {host ? (
            <>
              <select
                aria-label={t('Local address', 'Yerel adres')}
                value={host}
                onChange={(event) => setSelected(event.target.value)}
              >
                {options.map((address) => (
                  <option key={address}>{address}</option>
                ))}
              </select>
              <button
                className="primary"
                disabled={busy}
                onClick={() => perform(() => action('start', { host }))}
              >
                <ScanLine />
                {t('Show QR code', 'QR kodunu göster')}
              </button>
            </>
          ) : (
            <strong>
              {t(
                'Connect this PC to a local network first.',
                'Önce bilgisayarı yerel bir ağa bağla.',
              )}
            </strong>
          )}
        </section>
        {help}
      </div>
    )
  if (state.phase === 'invite' || state.phase === 'pending')
    return (
      <div className="phone-columns">
        <section className="phone-box phone-start">
          {state.phase === 'invite' ? (
            <>
              <div className="phone-qr">
                <QRCodeSVG
                  title="Bridge · Safari"
                  value={state.origin + '/#' + state.code}
                  level="M"
                  size={224}
                  marginSize={4}
                />
              </div>
              <strong>{t('Scan with Camera', 'Kamera ile okut')}</strong>
              <span>{state.origin}</span>
              <details>
                <summary>{t('Enter the invitation manually', 'Daveti elle gir')}</summary>
                <code>{state.code?.match(/.{4}/g)?.join(' ')}</code>
              </details>
            </>
          ) : (
            <>
              <div className="phone-mark">
                <ShieldCheck />
              </div>
              <h2>{t('Do the codes match?', 'Kodlar eşleşiyor mu?')}</h2>
              <output>{state.confirmation}</output>
              <button
                className="primary"
                disabled={busy || !time}
                onClick={() =>
                  perform(() => action('approve', { confirmation: state.confirmation }))
                }
              >
                <Check />
                {t('Approve', 'Onayla')}
              </button>
            </>
          )}
          <small>
            {t('Expires in', 'Kalan süre')} {Math.floor(time / 60)}:
            {String(time % 60).padStart(2, '0')}
          </small>
          {stop}
        </section>
        {help}
      </div>
    )
  const text = state.received?.text
  const fileList = (files: SharedFile[], incoming: boolean) =>
    files.map((file) => (
      <div className="phone-file" key={file.id}>
        <span>
          {file.name}
          <small>{(file.size / 1048576).toFixed(1)} MiB</small>
        </span>
        {incoming && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => perform(() => action('review', { id: file.id, accept: true }))}
          >
            {t('Save', 'Kaydet')}
          </button>
        )}
        <button
          aria-label={t('Remove', 'Kaldır') + ' ' + file.name}
          disabled={busy}
          onClick={() =>
            perform(() =>
              action(incoming ? 'review' : 'remove', {
                id: file.id,
                accept: false,
              }),
            )
          }
        >
          <X />
        </button>
      </div>
    ))
  return (
    <div className="phone-session">
      <div className="phone-top">
        <div>
          <strong>
            <Smartphone />{' '}
            {Date.now() - state.lastSeen < 12000
              ? t('Safari connected', 'Safari bağlı')
              : t('Waiting for Safari', 'Safari bekleniyor')}
          </strong>
          <small>
            {state.origin} · {Math.ceil(time / 60)} {t('min left', 'dk kaldı')}
          </small>
        </div>
        {stop}
      </div>
      <div className="phone-permissions">
        {(['files', 'presentation', 'media'] as const).map((name) => (
          <label key={name}>
            <input
              type="checkbox"
              checked={state.grants[name]}
              disabled={busy}
              onChange={(event) => {
                const enabled = event.target.checked
                perform(() => action('permission', { name, enabled }))
              }}
            />
            {name === 'files'
              ? t('Files & text', 'Dosya ve metin')
              : name === 'presentation'
                ? 'PowerPoint'
                : t('Media', 'Medya')}
          </label>
        ))}
      </div>
      <small>
        {t(
          'Turning off Files & text removes unsaved offers. Disconnecting ends all permissions.',
          'Dosya ve metni kapatmak kaydedilmemiş gönderileri kaldırır. Bağlantıyı kesince tüm izinler biter.',
        )}
      </small>
      {state.grants.files && (
        <div className="phone-columns">
          <section className="phone-box">
            <h3>
              <ArrowDownToLine />
              {t('From iPhone', 'iPhone’dan')}
            </h3>
            {fileList(state.incoming, true)}
            {state.saved && (
              <small>
                {t('Saved', 'Kaydedildi')} · {state.saved}
              </small>
            )}
            {text ? (
              <>
                <div className="phone-note">{text}</div>
                <button onClick={() => perform(() => navigator.clipboard.writeText(text))}>
                  <Copy />
                  {t('Copy text', 'Metni kopyala')}
                </button>
              </>
            ) : (
              !state.incoming.length && (
                <p>
                  {t(
                    'Accept files here. New messages replace the last one.',
                    'Dosyaları burada kabul et. Yeni mesaj son mesajın yerine geçer.',
                  )}
                </p>
              )
            )}
            <button onClick={() => perform(() => call('openFolder'))}>
              <FolderOpen />
              {t('Inbox', 'Gelen kutusu')}
            </button>
          </section>
          <section className="phone-box">
            <h3>
              <ArrowUpFromLine />
              {t('To iPhone', 'iPhone’a')}
            </h3>
            <input
              type="file"
              hidden
              ref={fileInput}
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files || [])
                event.target.value = ''
                perform(async () => {
                  for (const file of files) await upload(file, state.id)
                })
              }}
            />
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                native ? perform(() => call('pick', { pin: state.id })) : fileInput.current?.click()
              }
            >
              {t('Choose files', 'Dosya seç')}
            </button>
            <small>
              {t(
                '256 MiB per file. Tap Get file, then Save in Safari.',
                'Dosya başına 256 MiB. Safari’de Get file ve ardından Save seç.',
              )}
            </small>
            {fileList(state.outgoing, false)}
            <textarea
              value={draft}
              maxLength={8192}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('Text or link', 'Metin veya bağlantı')}
            />
            <button
              disabled={!draft.trim() || busy}
              onClick={() =>
                perform(async () => {
                  await action('text', { text: draft })
                  setDraft('')
                })
              }
            >
              {t('Send message', 'Mesaj gönder')}
            </button>
            {state.sent && (
              <button onClick={() => perform(() => action('clearText'))}>
                {t('Remove message', 'Mesajı kaldır')}
              </button>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
