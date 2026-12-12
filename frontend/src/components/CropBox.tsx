import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { CropRect } from '../api/types'

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se'
const minSize = 0.08

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/** Apply a drag of (dx, dy) — fractions of the picture — to one handle of the box. */
export function dragCrop(start: CropRect, handle: Handle, dx: number, dy: number): CropRect {
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) }
  }
  let { x, y } = start
  let right = start.x + start.w
  let bottom = start.y + start.h
  if (handle === 'nw' || handle === 'sw') x = clamp(start.x + dx, 0, right - minSize)
  if (handle === 'ne' || handle === 'se') right = clamp(right + dx, x + minSize, 1)
  if (handle === 'nw' || handle === 'ne') y = clamp(start.y + dy, 0, bottom - minSize)
  if (handle === 'sw' || handle === 'se') bottom = clamp(bottom + dy, y + minSize, 1)
  return { x, y, w: right - x, h: bottom - y }
}

/**
 * The picture with a box to drag around the sample: only what is inside the box is searched,
 * so the order sheet, the table and other labels do not get in the way.
 */
export function CropBox({ src, crop, onChange }: { src: string; crop: CropRect; onChange: (crop: CropRect) => void }) {
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<{ handle: Handle; x: number; y: number; start: CropRect } | null>(null)

  function begin(handle: Handle) {
    return (event: PointerEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
      drag.current = { handle, x: event.clientX, y: event.clientY, start: crop }
    }
  }

  function move(event: PointerEvent<HTMLElement>) {
    const state = drag.current
    const box = frame.current?.getBoundingClientRect()
    if (!state || !box || box.width === 0 || box.height === 0) return
    onChange(dragCrop(state.start, state.handle, (event.clientX - state.x) / box.width, (event.clientY - state.y) / box.height))
  }

  function end() {
    drag.current = null
  }

  // Arrow keys move the box (Shift: grow/shrink), for keyboard users.
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = 0.02
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const delta = moves[event.key]
    if (!delta) return
    event.preventDefault()
    onChange(dragCrop(crop, event.shiftKey ? 'se' : 'move', delta[0], delta[1]))
  }

  const pct = (value: number) => `${(value * 100).toFixed(2)}%`
  return (
    <div className="crop-frame" ref={frame} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <img src={src} alt="Ảnh vừa chụp" draggable={false} />
      <div
        className="crop-box"
        role="slider"
        tabIndex={0}
        aria-label="Vùng tìm kiếm — kéo để di chuyển, kéo góc để đổi cỡ (phím mũi tên; Shift + mũi tên để đổi cỡ)"
        aria-valuetext={`${Math.round(crop.w * 100)}% × ${Math.round(crop.h * 100)}% ảnh`}
        style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.w), height: pct(crop.h) }}
        onPointerDown={begin('move')}
        onKeyDown={onKey}
      >
        {(['nw', 'ne', 'sw', 'se'] as const).map((handle) => (
          <span key={handle} className={`crop-handle ${handle}`} onPointerDown={begin(handle)} aria-hidden="true" />
        ))}
      </div>
    </div>
  )
}
