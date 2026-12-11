const drivePatterns = [
  /^https:\/\/drive\.google\.com\/file\/d\/([\w-]{10,})/,
  /^https:\/\/drive\.google\.com\/(?:open|uc)\?(?:.*&)?id=([\w-]{10,})/,
  /^https:\/\/drive\.usercontent\.google\.com\/download\?(?:.*&)?id=([\w-]{10,})/,
  /^https:\/\/lh3\.googleusercontent\.com\/d\/([\w-]{10,})/,
]

/** Google Drive file id from the link forms used in the old sheet; null for anything else. */
export function driveFileId(url: string | null | undefined): string | null {
  if (!url) return null
  const text = url.trim()
  for (const pattern of drivePatterns) {
    const match = pattern.exec(text)
    if (match?.[1]) return match[1]
  }
  return null
}

/**
 * Image URL served by Google for a Drive file, sized to `width` pixels. The browser loads it
 * straight from Google (the server never fetches it); it shows only for files shared by link.
 */
export function driveImageUrl(url: string | null | undefined, width: number): string | null {
  const id = driveFileId(url)
  return id ? `https://lh3.googleusercontent.com/d/${id}=w${width}` : null
}

export function driveViewUrl(url: string | null | undefined): string | null {
  const id = driveFileId(url)
  return id ? `https://drive.google.com/file/d/${id}/view` : null
}
