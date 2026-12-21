import { ApiError, apiJson, apiVoid } from './client'

export type CaptureKind = 'order' | 'sample'

export type CaptureSession = { token: string; expiresAt: string }

/** Newest photo number per kind; a higher number means a new (or retaken) photo. */
export type CaptureStatus = { phoneConnected: boolean; photos: Partial<Record<CaptureKind, number>>; expiresAt: string }

export type PhoneSession = { ownerName: string; expiresAt: string }

const base = '/api/phone-capture'

/** Computer side (signed in). */
export const phoneCapture = {
  create: () => apiJson<CaptureSession>(base, { method: 'POST' }),
  status: (token: string, signal?: AbortSignal) => apiJson<CaptureStatus>(`${base}/${encodeURIComponent(token)}`, { signal }),
  close: (token: string) => apiVoid(`${base}/${encodeURIComponent(token)}`, { method: 'DELETE' }),
  async photo(token: string, kind: CaptureKind): Promise<File> {
    const response = await fetch(`${base}/${encodeURIComponent(token)}/photos/${kind}`, { credentials: 'same-origin' })
    if (!response.ok) throw new ApiError(response.status, null)
    const type = response.headers.get('Content-Type') ?? 'image/jpeg'
    return new File([await response.arrayBuffer()], `${kind}-phone.jpg`, { type })
  },
}

/** Phone side: holds only the token from the QR code. */
export const phoneUpload = {
  open: (token: string) => apiJson<PhoneSession>(`${base}/${encodeURIComponent(token)}/phone`),
  send(token: string, kind: CaptureKind, photo: Blob) {
    const form = new FormData()
    form.append('file', photo, `${kind}.jpg`)
    return apiJson<{ sequence: number }>(`${base}/${encodeURIComponent(token)}/phone/photos/${kind}`, { method: 'POST', body: form })
  },
}

/** The address the phone opens: this server, as the computer reached it. */
export function phoneLink(token: string): string {
  return `${window.location.origin}/phone/${encodeURIComponent(token)}`
}

/** A computer that opened the app as localhost gives the phone an address it cannot reach. */
export function isLocalOnly(hostname = window.location.hostname): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost')
}
