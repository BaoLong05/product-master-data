import { useEffect, useId, useState } from 'react'
import { Camera, FileText, ImagePlus, Tag, Upload } from 'lucide-react'
import type { Photo } from '../api/types'
import { useImageViewer } from './ImageViewer'
import { ZoomImage } from './ZoomImage'

type Props = {
  label: string
  hint: string
  /** Photo already saved on the server. */
  photo: Photo | null
  /** Photo chosen but not uploaded yet. */
  pending: Blob | null
  busy?: boolean
  error?: string
  /** Leave out for someone who may only look at the photo. */
  onSelect?: (file: File) => void
  /** Open the viewer yourself (e.g. with the item's other photos); default: this photo alone. */
  onOpen?: () => void
}

/** One of the two photo slots of an item: the order sheet or the sample. */
export function PhotoSlot({ label, hint, photo, pending, busy = false, error, onSelect, onOpen }: Props) {
  const view = useImageViewer()
  const Icon = label.toLowerCase().includes('lệnh') ? FileText : Tag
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
          <span className={`badge ${pending ? 'warn' : 'accent'}`}>{pending ? 'Chưa lưu' : 'Đã lưu'}</span>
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
        </div>
      ) : (
        <div className="photo-slot-empty" aria-hidden="true">
          <ImagePlus />
          Chưa có ảnh
        </div>
      )}
      {onSelect && (
      <div className="photo-slot-actions">
        <label className="button primary capture" htmlFor={`${id}-camera`}>
          <Camera aria-hidden="true" />
          {previewUrl ? 'Chụp lại' : 'Chụp ảnh'}
        </label>
        <input
          id={`${id}-camera`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          capture="environment"
          disabled={busy}
          onChange={handleChange}
          aria-label={`Chụp ${label.toLowerCase()}`}
        />
        <label className="button" htmlFor={`${id}-file`}>
          <Upload aria-hidden="true" />
          Chọn file
        </label>
        <input
          id={`${id}-file`}
          className="visually-hidden"
          type="file"
          accept="image/*"
          disabled={busy}
          onChange={handleChange}
          aria-label={`Chọn file ${label.toLowerCase()}`}
        />
      </div>
      )}
      {busy && <p className="muted" role="status">Đang tải ảnh lên…</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
