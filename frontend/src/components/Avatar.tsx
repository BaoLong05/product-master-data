import { useState } from 'react'

export function initials(name: string | undefined | null): string {
  if (!name) return '?'
  const words = name.trim().split(/\s+/)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase()
}

/** A person's profile picture, or their initials when they have none (or it fails to load). */
export function Avatar({ name, url, size = 34, className }: { name: string | undefined | null; url?: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) }
  if (url && failed !== url) {
    return <img className={`avatar avatar-image ${className ?? ''}`} src={url} alt="" style={style} onError={() => setFailed(url)} />
  }
  return (
    <span className={`avatar ${className ?? ''}`} aria-hidden="true" style={style}>
      {initials(name)}
    </span>
  )
}
