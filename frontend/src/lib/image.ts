const defaultMaxEdge = 3200

/**
 * Re-encode a camera photo as JPEG, upright and at most 3200px on the long edge.
 * This keeps uploads over wifi small and turns HEIC into JPEG where the browser can
 * decode it. If anything fails the original file is sent and the server validates it.
 */
export async function prepareImage(file: File, maxEdge = defaultMaxEdge): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    return blob ?? file
  } catch {
    return file
  }
}

/**
 * Turn a photo a quarter turn: 90 = clockwise, -90 = counter-clockwise.
 * The result is a JPEG; the long edge stays within the upload limit.
 */
export async function rotateImage(image: Blob, degrees: 90 | -90, maxEdge = defaultMaxEdge): Promise<Blob> {
  const bitmap = await createImageBitmap(image, { imageOrientation: 'from-image' })
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    // A quarter turn swaps width and height.
    canvas.width = height
    canvas.height = width
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas unavailable')
    context.translate(height / 2, width / 2)
    context.rotate((degrees * Math.PI) / 180)
    context.drawImage(bitmap, -width / 2, -height / 2, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) throw new Error('could not encode the photo')
    return blob
  } finally {
    bitmap.close()
  }
}

/** Download a saved photo and turn it, ready to upload again. */
export async function rotateSavedImage(url: string, degrees: 90 | -90): Promise<Blob> {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return rotateImage(await response.blob(), degrees)
}
