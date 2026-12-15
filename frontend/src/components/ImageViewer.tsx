import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Download, Maximize, MoveHorizontal, X } from 'lucide-react'
import { ZoomImage } from './ZoomImage'
import { t } from '../lib/i18n'

export type ViewerImage = {
  /** Picture shown in the viewer (the "view" size). */
  src: string
  /** Full resolution, for strong zoom and "Ảnh gốc". */
  original?: string
  title: string
}

type Open = (images: ViewerImage[], index?: number) => void

const ViewerContext = createContext<Open | null>(null)

/** Opens pictures in a pop-up over the page instead of a new browser tab. */
export function useImageViewer(): Open {
  return useContext(ViewerContext) ?? (() => {})
}

export function ImageViewerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ images: ViewerImage[]; index: number } | null>(null)
  const open = useCallback<Open>((images, index = 0) => {
    if (images.length > 0) setState({ images, index: Math.min(Math.max(index, 0), images.length - 1) })
  }, [])
  return (
    <ViewerContext.Provider value={open}>
      {children}
      {state && (
        <ImageViewer
          images={state.images}
          index={state.index}
          onIndex={(index) => setState((current) => (current ? { ...current, index } : current))}
          onClose={() => setState(null)}
        />
      )}
    </ViewerContext.Provider>
  )
}

type Fit = 'width' | 'whole'
const fitKey = 'viewer.fit.v1'

function savedFit(): Fit {
  try {
    return localStorage.getItem(fitKey) === 'whole' ? 'whole' : 'width'
  } catch {
    return 'width'
  }
}

function ImageViewer({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: ViewerImage[]
  index: number
  onIndex: (index: number) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  /** "width": the picture fills the width and the mouse wheel scrolls it; "whole": all of it on screen. */
  const [fit, setFit] = useState<Fit>(savedFit)

  useEffect(() => {
    try {
      localStorage.setItem(fitKey, fit)
    } catch {
      // Not remembered in private mode.
    }
  }, [fit])

  useEffect(() => {
    if (stage.current) stage.current.scrollTop = 0
  }, [index, fit])
  const image = images[index]!
  const many = images.length > 1
  const step = useMemo(
    () => (delta: number) => onIndex((index + delta + images.length) % images.length),
    [index, images.length, onIndex],
  )

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal?.()
  }, [])

  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' && many) step(1)
      if (event.key === 'ArrowLeft' && many) step(-1)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [many, step])

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={image.title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // A click on the dark backdrop (the dialog itself) closes it.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <header className="viewer-bar">
        <strong>{image.title}</strong>
        {many && (
          <span className="muted small">
            {index + 1}/{images.length}
          </span>
        )}
        <span className="viewer-actions">
          <button
            type="button"
            className="button ghost small"
            onClick={() => setFit(fit === 'width' ? 'whole' : 'width')}
            title={fit === 'width' ? t('viewer.fitWholeHint') : t('viewer.fitWidthHint')}
          >
            {fit === 'width' ? <Maximize aria-hidden="true" /> : <MoveHorizontal aria-hidden="true" />}
            {fit === 'width' ? t('viewer.fitWhole') : t('viewer.fitWidth')}
          </button>
          {image.original && (
            <a className="button ghost small" href={image.original} target="_blank" rel="noreferrer">
              <Download aria-hidden="true" />
              {t('viewer.original')}
            </a>
          )}
          <button type="button" className="icon-button" onClick={onClose} aria-label={t('viewer.close')}>
            <X aria-hidden="true" />
          </button>
        </span>
      </header>
      <div
        ref={stage}
        className={`viewer-stage fit-${fit}`}
        onClick={(event) => event.target === event.currentTarget && onClose()}
      >
        {many && (
          <button type="button" className="viewer-nav prev" onClick={() => step(-1)} aria-label={t('viewer.previous')}>
            <ChevronLeft aria-hidden="true" />
          </button>
        )}
        <ZoomImage key={image.src} src={image.src} zoomSrc={image.original} alt={image.title} className="viewer-image" />
        {many && (
          <button type="button" className="viewer-nav next" onClick={() => step(1)} aria-label={t('viewer.next')}>
            <ChevronRight aria-hidden="true" />
          </button>
        )}
      </div>
    </dialog>
  )
}
