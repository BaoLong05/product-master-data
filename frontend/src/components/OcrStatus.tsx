import { AlertTriangle, LoaderCircle, ScanText, Undo2 } from 'lucide-react'
import { qualityMessage } from '../ocr/quality'
import type { ReaderState } from '../ocr/useOrderReader'
import { t } from '../lib/i18n'

type Props = {
  state: ReaderState
  filled: number
  toCheck: number
  onUndo?: () => void
}

/** What reading the order sheet photo did, shown under the photos. */
export function OcrStatus({ state, filled, toCheck, onUndo }: Props) {
  if (state.status === 'idle') return null

  if (state.status === 'reading') {
    return (
      <div className="ocr-status" role="status">
        <LoaderCircle className="spin" aria-hidden="true" />
        <span>{t('ocr.reading')}</span>
      </div>
    )
  }

  if (state.status === 'read') {
    const { reading } = state
    const notes = reading.quality.issues.map(qualityMessage)
    return (
      <div className="ocr-status done" role="status">
        <ScanText aria-hidden="true" />
        <div>
          <strong>{t('ocr.read', { title: reading.template.title })}</strong>
          <span className="muted small">
            {filled === 0
              ? t('ocr.nothingToFill')
              : t(toCheck > 0 ? 'ocr.filledCheck' : 'ocr.filled', { filled, check: toCheck, seconds: (reading.millis / 1000).toFixed(1) })}
          </span>
          {notes.map((note) => (
            <span key={note} className="small ocr-note">
              {note}
            </span>
          ))}
        </div>
        {onUndo && filled > 0 && (
          <button type="button" className="button ghost small" onClick={onUndo}>
            <Undo2 aria-hidden="true" />
            {t('ocr.undo')}
          </button>
        )}
      </div>
    )
  }

  const message =
    state.status === 'failed'
      ? t('ocr.failed', { message: state.message })
      : state.quality.issues.length > 0
        ? `${state.quality.issues.map(qualityMessage).join(' ')} ${t('ocr.orTypeIn')}`
        : t('ocr.unrecognised')
  return (
    <div className="ocr-status warn" role="alert">
      <AlertTriangle aria-hidden="true" />
      <span>{message}</span>
    </div>
  )
}
