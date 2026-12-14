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
