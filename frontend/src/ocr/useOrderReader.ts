import { useCallback, useEffect, useRef, useState } from 'react'
import type { OrderReading } from './readOrder'
import type { Quality } from './quality'
import { t } from '../lib/i18n'

export type ReaderState =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'read'; reading: Extract<OrderReading, { status: 'read' }> }
  | { status: 'unreadable'; quality: Quality; recognised: boolean }
  | { status: 'failed'; message: string }

/**
 * Reads the order sheet photo in the browser. The OCR code and engine are loaded on demand
 * (and warmed up when `enabled` turns on), so the rest of the app stays light.
 */
export function useOrderReader(enabled: boolean, onRead: (reading: Extract<OrderReading, { status: 'read' }>) => void) {
  const [state, setState] = useState<ReaderState>({ status: 'idle' })
  const latest = useRef(0)
  const callback = useRef(onRead)
  useEffect(() => {
    callback.current = onRead
  })

  useEffect(() => {
    if (enabled) void import('./engine').then((engine) => engine.warmUp()).catch(() => undefined)
  }, [enabled])

  const read = useCallback(async (photo: Blob) => {
    const token = ++latest.current
    setState({ status: 'reading' })
    try {
      const { readOrderPhoto } = await import('./readOrder')
      const reading = await readOrderPhoto(photo)
      if (token !== latest.current) return
      // A blurred photo gives garbage even when the form is recognised: ask for a retake instead.
      if (reading.status === 'unrecognised' || reading.quality.issues.includes('blurry')) {
        setState({ status: 'unreadable', quality: reading.quality, recognised: reading.status === 'read' })
        return
      }
      setState({ status: 'read', reading })
      callback.current(reading)
    } catch (error) {
      if (token !== latest.current) return
      const message = error instanceof Error ? error.message : typeof error === 'string' ? error : t('ocr.unknownError')
      setState({ status: 'failed', message })
    }
  }, [])

  const reset = useCallback(() => {
    latest.current++
    setState({ status: 'idle' })
  }, [])

  return { state, read, reset }
}
