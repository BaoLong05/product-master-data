import { AlertTriangle, LoaderCircle, ScanText, Undo2 } from 'lucide-react'
import { qualityMessages } from '../ocr/quality'
import type { ReaderState } from '../ocr/useOrderReader'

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
        <span>Đang đọc ảnh lệnh…</span>
      </div>
    )
  }

  if (state.status === 'read') {
    const { reading } = state
    const notes = reading.quality.issues.map((issue) => qualityMessages[issue])
    return (
      <div className="ocr-status done" role="status">
        <ScanText aria-hidden="true" />
        <div>
          <strong>Đã đọc lệnh mẫu {reading.template.title}</strong>
          <span className="muted small">
            {filled === 0
              ? ' · Không có ô trống nào cần điền.'
              : ` · Điền ${filled} ô${toCheck > 0 ? `, ${toCheck} ô tô vàng cần kiểm tra lại` : ''} (${(reading.millis / 1000).toFixed(1)} giây).`}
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
            Bỏ kết quả đọc
          </button>
        )}
      </div>
    )
  }

  const message =
    state.status === 'failed'
      ? `Không đọc được ảnh lệnh (${state.message}). Bạn vẫn nhập tay bình thường.`
      : state.quality.issues.length > 0
        ? `${state.quality.issues.map((issue) => qualityMessages[issue]).join(' ')} Hoặc nhập tay bình thường.`
        : 'Không nhận ra mẫu lệnh: chụp thẳng, thấy đủ cả tờ lệnh rồi thử lại. Hoặc nhập tay bình thường.'
  return (
    <div className="ocr-status warn" role="alert">
      <AlertTriangle aria-hidden="true" />
      <span>{message}</span>
    </div>
  )
}
