// Reading the order sheet ("lệnh") photo: recognise which of the two forms it is, line it up
// with the reference form, then read only the boxes marked for OCR.

import { readLines, readWords } from './engine'
import { better, fold, mergeLines, parseField, type FieldReading, type OrderField } from './fields'
import { fitsTemplate } from './match'
import { assessQuality, type Quality } from './quality'
import { binarizeWithoutLines, downscale, flatten, fromRgba, warpZone, type Gray } from './raster'
import { templates, type OrderTemplate } from './templates'
import { project } from './homography'

export type OrderReading =
  | { status: 'read'; template: OrderTemplate; fields: Partial<Record<OrderField, FieldReading>>; quality: Quality; millis: number }
  | { status: 'unrecognised'; quality: Quality; millis: number }

/** Largest side the photo is worked on at (phone photos are often 4000 px). */
const workingSize = 2560
/** Size of the page used to find the form's labels. */
const layoutSize = 1600
/** Zones are read at this multiple of their size in the reference photo. */
const zoneScale = 1.6

export async function decodePhoto(photo: Blob): Promise<Gray> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' })
  try {
    const scale = Math.min(1, workingSize / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(bitmap, 0, 0, width, height)
    return fromRgba(context.getImageData(0, 0, width, height).data, width, height)
  } finally {
    bitmap.close()
  }
}

export async function readOrderPhoto(photo: Blob): Promise<OrderReading> {
  const started = performance.now()
  const image = await decodePhoto(photo)
  const quality = assessQuality(image)

  const scale = Math.min(1, layoutSize / Math.max(image.width, image.height))
  const words = (await readWords(downscale(image, scale)))
    .filter((word) => word.confidence >= 40)
    .map((word) => ({ key: fold(word.text), x: word.x / scale, y: word.y / scale }))
    .filter((word) => word.key.length >= 3)

  const fit = fitsTemplate(templates, words, Math.hypot(image.width, image.height))
  if (!fit) return { status: 'unrecognised', quality, millis: performance.now() - started }

  const fields: Partial<Record<OrderField, FieldReading>> = {}
  const map = (x: number, y: number) => project(fit.h, x, y)
  for (const [field, zone] of Object.entries(fit.template.zones) as [OrderField, readonly [number, number, number, number]][]) {
    const flat = flatten(warpZone(image, map, zone, zoneScale))
    const plainLines = await readLines(flat)
    let reading = parseField(field, plainLines)
    if (reading?.certainty !== 'high') {
      // A clean black-and-white copy without table lines reads better on dark or noisy photos;
      // combine the two line by line.
      const binaryLines = await readLines(binarizeWithoutLines(flat))
      const merged = mergeLines(plainLines, binaryLines)
      reading = better(better(reading, parseField(field, binaryLines)), merged ? parseField(field, merged) : null)
    }
    if (reading) fields[field] = reading
  }
  return { status: 'read', template: fit.template, fields, quality, millis: performance.now() - started }
}
