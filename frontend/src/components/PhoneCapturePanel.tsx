import { useEffect, useMemo, useRef, useState } from 'react'
import { Smartphone, TriangleAlert } from 'lucide-react'
import { renderSVG } from 'uqr'
import { ApiError } from '../api/client'
import { isLocalOnly, phoneCapture, phoneLink, type CaptureKind, type CaptureSession } from '../api/phoneCapture'
import { currentLocale, t } from '../lib/i18n'

const storageKey = 'phoneCapture.v1'
const pollMillis = 1500

function savedSession(): CaptureSession | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as CaptureSession | null
    return saved && typeof saved.token === 'string' && new Date(saved.expiresAt).getTime() > Date.now() ? saved : null
  } catch {
    return null
  }
}

function save(session: CaptureSession | null) {
  try {
    if (session) sessionStorage.setItem(storageKey, JSON.stringify(session))
    else sessionStorage.removeItem(storageKey)
  } catch {
    // storage unavailable: the pairing then lasts as long as this page
  }
}

type Props = {
  /** A photo arrived from the phone: treat it like a file the person chose. */
  onPhoto: (kind: CaptureKind, file: File) => void
}

/**
 * "Chụp bằng điện thoại": shows a QR code; the phone that scans it sends its photos straight into this form.
 * The pairing survives "Nhập mẫu tiếp" and reloads of this tab, so one scan serves a whole batch of samples.
 */
export function PhoneCapturePanel({ onPhoto }: Props) {
  const [session, setSession] = useState<CaptureSession | null>(savedSession)
  const [connected, setConnected] = useState(false)
  const [showQr, setShowQr] = useState(true)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [received, setReceived] = useState<{ kind: CaptureKind; at: Date } | null>(null)
  const wasConnected = useRef(false)
  const deliver = useRef(onPhoto)
  deliver.current = onPhoto

  const token = session?.token ?? null
  const link = token ? phoneLink(token) : ''
  const qr = useMemo(() => (link ? `data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(link, { border: 2 }))}` : ''), [link])

  useEffect(() => {
    if (!token) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    // Photos already waiting when this page (re)opened were meant for an earlier form.
    let seen: Partial<Record<CaptureKind, number>> | null = null

    async function poll() {
      try {
        const status = await phoneCapture.status(token!, controller.signal)
        if (stopped) return
        // Once the phone is in, the QR code only takes up room.
        if (status.phoneConnected && !wasConnected.current) setShowQr(false)
        wasConnected.current = status.phoneConnected
        setConnected(status.phoneConnected)
        if (seen === null) {
          seen = { ...status.photos }
        } else {
          for (const kind of ['order', 'sample'] as const) {
            const number = status.photos[kind]
            if (number === undefined || number <= (seen[kind] ?? 0)) continue
            seen[kind] = number
            try {
              const file = await phoneCapture.photo(token!, kind)
              if (stopped) return
              deliver.current(kind, file)
              setReceived({ kind, at: new Date() })
              setError('')
            } catch (failure) {
              setError(t('phone.fetchFailed', { error: failure instanceof Error ? failure.message : '' }))
            }
          }
        }
      } catch (failure) {
        if (stopped) return
        if (failure instanceof ApiError && failure.status === 404) {
          save(null)
          setSession(null)
          setConnected(false)
          setExpired(true)
          return
        }
        // A dropped wifi packet: keep trying.
      }
      if (!stopped) timer = setTimeout(() => void poll(), pollMillis)
    }

    void poll()
    return () => {
      stopped = true
      controller.abort()
      clearTimeout(timer)
    }
  }, [token])

  async function start() {
    setStarting(true)
    setError('')
    setExpired(false)
    try {
      const created = await phoneCapture.create()
      save(created)
      wasConnected.current = false
      setSession(created)
      setShowQr(true)
      setReceived(null)
    } catch (failure) {
      setError(t('phone.failed', { error: failure instanceof Error ? failure.message : '' }))
    } finally {
      setStarting(false)
    }
  }

  function stop() {
    if (token) void phoneCapture.close(token).catch(() => {})
    save(null)
    wasConnected.current = false
    setSession(null)
    setConnected(false)
    setReceived(null)
  }

  const localOnly = isLocalOnly()

  return (
    <section className="card phone-capture" aria-label={t('phone.title')}>
      <div className="phone-capture-head">
        <strong>
          <Smartphone aria-hidden="true" />
          {t('phone.title')}
        </strong>
        {session && <span className={`badge ${connected ? 'accent' : 'warn'}`}>{connected ? t('phone.badgeConnected') : t('phone.badgeWaiting')}</span>}
      </div>

      {!session ? (
        <div className="phone-capture-start">
          <p className="muted small">{expired ? t('phone.expired') : t('phone.intro')}</p>
          <button type="button" className="button" onClick={() => void start()} disabled={starting}>
            <Smartphone aria-hidden="true" />
            {t('phone.connect')}
          </button>
        </div>
      ) : (
        <div className="phone-capture-body">
          {showQr && (
            <div className="phone-capture-qr">
              <img src={qr} alt={t('phone.qrAlt')} width={168} height={168} />
              <div>
                <p>{t('phone.scan')}</p>
                <p className="muted small phone-capture-link">{link}</p>
              </div>
            </div>
          )}
          <p className="small" role="status">
            {received
              ? t('phone.received', {
                  photo: received.kind === 'order' ? t('photo.order').toLowerCase() : t('photo.sample').toLowerCase(),
                  time: received.at.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                })
              : connected
                ? t('phone.connected')
                : t('phone.waiting')}
          </p>
          <div className="phone-capture-actions">
            <button type="button" className="button ghost" onClick={() => setShowQr((shown) => !shown)}>
              {showQr ? t('phone.hideQr') : t('phone.showQr')}
            </button>
            <button type="button" className="button ghost" onClick={stop}>
              {t('phone.disconnect')}
            </button>
          </div>
        </div>
      )}

      {localOnly && (
        <p className="phone-capture-warning small">
          <TriangleAlert aria-hidden="true" />
          {t('phone.localhost')}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
