import { useEffect, useId, useState } from 'react'
import { Camera, FileText, ImagePlus, RotateCcw, RotateCw, Tag, Upload } from 'lucide-react'
import type { Photo } from '../api/types'
import { useImageViewer } from './ImageViewer'
import { ZoomImage } from './ZoomImage'
import { t } from '../lib/i18n'

type Props = {
  label: string
  /** Which slot: picks the icon. */
  kind?: 'order' | 'sample'
  hint: string
  /** Photo already saved on the server. */
  photo: Photo | null
  /** Photo chosen but not uploaded yet. */
  pending: Blob | null
  busy?: boolean
  error?: string
  /** Leave out for someone who may only look at the photo. */
  onSelect?: (file: File) => void
  /** Turn the photo a quarter turn (90 = clockwise). Leave out to hide the rotate buttons. */
  onRotate?: (degrees: 90 | -90) => void
  /** Open the viewer yourself (e.g. with the item's other photos); default: this photo alone. */
  onOpen?: () => void
}

/** One of the two photo slots of an item: the order sheet or the sample. */
export function PhotoSlot({ label, kind = 'sample', hint, photo, pending, busy = false, error, onSelect, onRotate, onOpen }: Props) {
  const view = useImageViewer()
  const Icon = kind === 'order' ? FileText : Tag
  const id = useId()
  const [pendingUrl, setPendingUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!pending) {
      setPendingUrl(null)
      return
    }
    const url = URL.createObjectURL(pending)
    setPendingUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [pending])

  const previewUrl = pendingUrl ?? photo?.viewUrl ?? null

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) onSelect?.(file)
  }

  return (
    <div className={`photo-slot${previewUrl ? ' has-photo' : ''}`} aria-busy={busy}>
      <div className="photo-slot-head">
        <strong>
          <Icon aria-hidden="true" />
          {label}
        </strong>
        {previewUrl ? (
          <span className={`badge ${pending ? 'warn' : 'accent'}`}>{pending ? t('photo.unsaved') : t('photo.saved')}</span>
        ) : (
          <span className="muted small">{hint}</span>
        )}
      </div>
      {previewUrl ? (
        <div className="photo-slot-preview">
          <ZoomImage
            src={previewUrl}
            zoomSrc={photo && !pending ? photo.originalUrl : undefined}
            alt={label}
            onClick={() => (onOpen ? onOpen() : view([{ src: previewUrl, original: photo && !pending ? photo.originalUrl : undefined, title: label }]))}
          />
          {onRotate && (
            <div className="photo-slot-rotate">
              <button type="button" className="button icon-button" disabled={busy} onClick={() => onRotate(-90)} title={t('photo.rotateLeft')} aria-label={t('photo.rotateLeft')}>
                <RotateCcw aria-hidden="true" />
              </button>
              <button type="button" className="button icon-button" disabled={busy} onClick={() => onRotate(90)} title={t('photo.rotateRight')} aria-label={t('photo.rotateRight')}>
                <RotateCw aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="photo-slot-empty" aria-hidden="true">
          <ImagePlus />
          {t('photo.none')}
        </div>
      )}
      {onSelect && (
      <div className="photo-slot-actions">
        <label className="button primary capture" htmlFor={`${id}-camera`}>
          <Camera aria-hidden="true" />
          {previewUrl ? t('photo.retake') : t('photo.take')}
        </label>
        <input
          id={`${id}-camera`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={busy}
          onChange={handleChange}
          aria-label={t('photo.takeFor', { label: label.toLowerCase() })}
        />
        <label className="button" htmlFor={`${id}-file`}>
          <Upload aria-hidden="true" />
          {t('photo.chooseFile')}
        </label>
        <input
          id={`${id}-file`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={handleChange}
          aria-label={t('photo.chooseFileFor', { label: label.toLowerCase() })}
        />
      </div>
      )}
      {busy && <p className="muted" role="status">{t('photo.uploading')}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
