import { useEffect, useId, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { Camera, CheckCircle2, FileText, ImagePlus, Tag } from 'lucide-react'
import { ApiError } from '../api/client'
import { phoneUpload, type CaptureKind, type PhoneSession } from '../api/phoneCapture'
import { prepareImage } from '../lib/image'
import { currentLocale, t } from '../lib/i18n'

type Shot = { url: string; sentAt: Date | null; sending: boolean; error: string }

/**
 * Opened on the phone from the QR code on the computer. No sign-in: the link itself is the pass,
 * and all it allows is handing the two photos to that computer's form.
 */
export function PhoneCapturePage() {
  const token = useParams().token ?? ''
  const [session, setSession] = useState<PhoneSession | null>(null)
  const [problem, setProblem] = useState<'expired' | 'offline' | null>(null)
  const [shots, setShots] = useState<Partial<Record<CaptureKind, Shot>>>({})

  useEffect(() => {
    let cancelled = false
    phoneUpload
      .open(token)
      .then((opened) => !cancelled && setSession(opened))
      .catch((error: unknown) => !cancelled && setProblem(error instanceof ApiError && error.status === 404 ? 'expired' : 'offline'))
    return () => {
      cancelled = true
    }
  }, [token])

  // Previews of this visit, freed when leaving the page.
  const previews = useRef<string[]>([])
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), [])

  async function send(kind: CaptureKind, file: File) {
    const photo = await prepareImage(file)
    const url = URL.createObjectURL(photo)
    previews.current.push(url)
    setShots((current) => ({ ...current, [kind]: { url, sentAt: null, sending: true, error: '' } }))
    try {
      await phoneUpload.send(token, kind, photo)
      setShots((current) => ({ ...current, [kind]: { url, sentAt: new Date(), sending: false, error: '' } }))
    } catch (error) {
      if (error instanceof ApiError && error.code === 'capture_expired') setProblem('expired')
      const message = error instanceof Error ? error.message : ''
      setShots((current) => ({ ...current, [kind]: { url, sentAt: null, sending: false, error: t('phonePage.sendFailed', { error: message }) } }))
    }
  }

  return (
    <main className="phone-page">
      <h1 className="page-title">{t('phonePage.title')}</h1>
      {problem === 'expired' ? (
        <p className="form-error" role="alert">{t('phonePage.expired')}</p>
      ) : problem === 'offline' ? (
        <p className="form-error" role="alert">{t('phonePage.offline')}</p>
      ) : !session ? (
        <p className="page-status" role="status">{t('app.loading')}</p>
      ) : (
        <>
          <p className="muted">{t('phonePage.for', { name: session.ownerName })}</p>
          <PhoneShot kind="order" shot={shots.order} onPick={(file) => void send('order', file)} />
          <PhoneShot kind="sample" shot={shots.sample} onPick={(file) => void send('sample', file)} />
        </>
      )}
    </main>
  )
}

function PhoneShot({ kind, shot, onPick }: { kind: CaptureKind; shot: Shot | undefined; onPick: (file: File) => void }) {
  const id = useId()
  const label = kind === 'order' ? t('photo.order') : t('photo.sample')
  const Icon = kind === 'order' ? FileText : Tag

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) onPick(file)
  }

  return (
    <section className="card phone-shot" aria-busy={shot?.sending ?? false}>
      <h2 className="card-title">
        <Icon aria-hidden="true" />
        {label}
      </h2>
      {shot ? (
        <img className="phone-shot-preview" src={shot.url} alt={label} />
      ) : (
        <div className="photo-slot-empty" aria-hidden="true">
          <ImagePlus />
          {t('photo.none')}
        </div>
      )}
      {shot?.sending && <p className="muted" role="status">{t('phonePage.sending')}</p>}
      {shot?.sentAt && (
        <p className="phone-shot-sent" role="status">
          <CheckCircle2 aria-hidden="true" />
          {t('phonePage.sent', { time: shot.sentAt.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' }) })}
        </p>
      )}
      {shot?.error && <p className="form-error" role="alert">{shot.error}</p>}
      <div className="photo-slot-actions">
        <label className="button primary capture" htmlFor={`${id}-camera`}>
          <Camera aria-hidden="true" />
          {shot ? t('photo.retake') : t('photo.take')}
        </label>
        <input
          id={`${id}-camera`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={shot?.sending}
          onChange={handleChange}
          aria-label={t('photo.takeFor', { label: label.toLowerCase() })}
        />
        <label className="button" htmlFor={`${id}-file`}>
          {t('phonePage.pick')}
        </label>
        <input
          id={`${id}-file`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          disabled={shot?.sending}
          onChange={handleChange}
          aria-label={t('photo.chooseFileFor', { label: label.toLowerCase() })}
        />
      </div>
    </section>
  )
}
