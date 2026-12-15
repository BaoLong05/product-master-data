import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { X } from 'lucide-react'
import { t } from '../lib/i18n'

/** Magnifications the person can pick; remembered in this browser. */
export const zoomLevels = [1.5, 2, 5] as const
/** 0 = magnifier switched off. */
type ZoomLevel = (typeof zoomLevels)[number] | 0
const storageKey = 'zoom.level.v1'
const lensSize = 260
/** Longest side of the "view" image; zooming further than that loads the original. */
const viewSize = 1600

function savedLevel(): ZoomLevel {
  try {
    const saved = localStorage.getItem(storageKey)
    const value = Number(saved)
    return saved !== null && (value === 0 || (zoomLevels as readonly number[]).includes(value)) ? (value as ZoomLevel) : 2
  } catch {
    return 2
  }
}

/** Only for a real mouse: on touch screens there is nothing to hover. */
function canHover(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches
}

type Props = {
  src: string
  /** Full-resolution picture for strong magnification (falls back to src). */
  zoomSrc?: string
  alt: string
  className?: string
  onClick?: () => void
}

type Lens = { left: number; top: number; style: CSSProperties }

/**
 * An image with a magnifying lens that follows the mouse (×1.5, ×2 or ×5, or switched off with ✕).
 * Clicking still works (e.g. to open the viewer); the zoom buttons appear while the mouse is over
 * the image. The choice is remembered in this browser.
 */
export function ZoomImage({ src, zoomSrc, alt, className, onClick }: Props) {
  const image = useRef<HTMLImageElement>(null)
  const [level, setLevel] = useState<ZoomLevel>(savedLevel)
  const [lens, setLens] = useState<Lens | null>(null)
  const [hovering, setHovering] = useState(false)
  const [hoverable] = useState(canHover)

  // Scrolling moves the picture under a still mouse: hide the lens until the mouse moves again.
  useEffect(() => {
    if (!lens) return
    const hide = () => setLens(null)
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    window.addEventListener('wheel', hide, { passive: true })
    return () => {
      window.removeEventListener('scroll', hide, { capture: true })
      window.removeEventListener('wheel', hide)
    }
  }, [lens])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(level))
    } catch {
      // Private mode: the choice just isn't remembered.
    }
  }, [level])

  function move(event: PointerEvent<HTMLImageElement>) {
    const element = image.current
    if (!hoverable || level === 0 || event.pointerType !== 'mouse' || !element || !element.naturalWidth) return
    // Where the picture is actually drawn inside the element (object-fit: contain).
    const box = element.getBoundingClientRect()
    const scale = Math.min(box.width / element.naturalWidth, box.height / element.naturalHeight)
    const drawnWidth = element.naturalWidth * scale
    const drawnHeight = element.naturalHeight * scale
    const left = box.left + (box.width - drawnWidth) / 2
    const top = box.top + (box.height - drawnHeight) / 2
    const x = event.clientX - left
    const y = event.clientY - top
    if (x < 0 || y < 0 || x > drawnWidth || y > drawnHeight) {
      setLens(null)
      return
    }
    const needed = Math.max(drawnWidth, drawnHeight) * level
    const source = needed > viewSize && zoomSrc ? zoomSrc : src
    // The lens sits beside the cursor and flips to stay on screen.
    const gap = 24
    const lensLeft = event.clientX + gap + lensSize > window.innerWidth ? event.clientX - gap - lensSize : event.clientX + gap
    const lensTop = Math.min(Math.max(8, event.clientY - lensSize / 2), window.innerHeight - lensSize - 8)
    setLens({
      left: lensLeft,
      top: lensTop,
      style: {
        backgroundImage: `url("${source}")`,
        backgroundSize: `${drawnWidth * level}px ${drawnHeight * level}px`,
        backgroundPosition: `${lensSize / 2 - x * level}px ${lensSize / 2 - y * level}px`,
      },
    })
  }

  return (
    <span
      className={`zoom-image${hovering && hoverable ? ' hovering' : ''}`}
      onPointerEnter={(event) => setHovering(event.pointerType === 'mouse')}
      onPointerLeave={() => {
        setHovering(false)
        setLens(null)
      }}
    >
      <img
        ref={image}
        src={src}
        alt={alt}
        className={className}
        onPointerMove={move}
        onClick={onClick}
        style={onClick ? { cursor: lens ? 'zoom-in' : 'pointer' } : undefined}
      />
      {hoverable && (
        <span className="zoom-levels" role="group" aria-label={t('zoom.levels')}>
          {zoomLevels.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={level === value}
              onClick={(event) => {
                event.stopPropagation()
                setLevel(value)
              }}
            >
              ×{value}
            </button>
          ))}
          <button
            type="button"
            className="zoom-off"
            aria-pressed={level === 0}
            aria-label={t('zoom.off')}
            title={t('zoom.off')}
            onClick={(event) => {
              event.stopPropagation()
              setLevel(0)
              setLens(null)
            }}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      )}
      {lens && (
        <span
          className="zoom-lens"
          aria-hidden="true"
          style={{ left: lens.left, top: lens.top, width: lensSize, height: lensSize, ...lens.style }}
        />
      )}
    </span>
  )
}
