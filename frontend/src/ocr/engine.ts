// Tesseract running in the browser (WebAssembly). The engine, its worker and the Vietnamese
// model are served by our own server under /ocr/, so nothing is fetched from the internet.

import type { OcrLine } from './fields'
import type { Gray } from './raster'

export type OcrWord = { text: string; confidence: number; x: number; y: number }

type TesseractWorker = import('tesseract.js').Worker

let workerPromise: Promise<TesseractWorker> | null = null
let queue: Promise<unknown> = Promise.resolve()

/** The app's root (not the current page, which may be /products/new). */
function base(): string {
  return new URL(`${import.meta.env.BASE_URL}ocr/`, window.location.origin).href
}

async function createWorker(): Promise<TesseractWorker> {
  const { createWorker } = await import('tesseract.js')
  return createWorker('vie', 1 /* LSTM only */, {
    workerPath: `${base()}worker.min.js`,
    corePath: `${base()}core`,
    langPath: `${base()}lang`,
    gzip: true,
    workerBlobURL: false,
  })
}

function worker(): Promise<TesseractWorker> {
  workerPromise ??= createWorker().catch((error: unknown) => {
    workerPromise = null
    throw error
  })
  return workerPromise
}

/** Load the engine ahead of time (e.g. when the form opens) so the first read is quicker. */
export function warmUp(): void {
  void worker().catch(() => undefined)
}

function toCanvas(image: Gray): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d')!
  const rgba = context.createImageData(image.width, image.height)
  for (let i = 0, j = 0; i < image.data.length; i++, j += 4) {
    const value = image.data[i]!
    rgba.data[j] = value
    rgba.data[j + 1] = value
    rgba.data[j + 2] = value
    rgba.data[j + 3] = 255
  }
  context.putImageData(rgba, 0, 0)
  return canvas
}

/** One job at a time on the single worker. */
function run<T>(job: (w: TesseractWorker) => Promise<T>): Promise<T> {
  const next = queue.then(async () => job(await worker()))
  queue = next.catch(() => undefined)
  return next
}

/** Every word on the page with its centre, for finding the form's printed labels. */
export function readWords(image: Gray): Promise<OcrWord[]> {
  return run(async (w) => {
    await w.setParameters({ tessedit_pageseg_mode: '11' as never })
    const { data } = await w.recognize(toCanvas(image), {}, { blocks: true })
    const words: OcrWord[] = []
    for (const block of data.blocks ?? [])
      for (const paragraph of block.paragraphs)
        for (const line of paragraph.lines)
          for (const word of line.words)
            words.push({
              text: word.text,
              confidence: word.confidence,
              x: (word.bbox.x0 + word.bbox.x1) / 2,
              y: (word.bbox.y0 + word.bbox.y1) / 2,
            })
    return words
  })
}

/** The text lines of one zone, each with its average word confidence. */
export function readLines(image: Gray): Promise<OcrLine[]> {
  return run(async (w) => {
    await w.setParameters({ tessedit_pageseg_mode: '6' as never })
    const { data } = await w.recognize(toCanvas(image), {}, { blocks: true })
    const lines: OcrLine[] = []
    for (const block of data.blocks ?? [])
      for (const paragraph of block.paragraphs)
        for (const line of paragraph.lines) {
          const words = line.words.filter((word) => word.text.trim())
          if (words.length === 0) continue
          lines.push({
            text: words.map((word) => word.text).join(' '),
            confidence: words.reduce((sum, word) => sum + word.confidence, 0) / words.length,
          })
        }
    return lines
  })
}
