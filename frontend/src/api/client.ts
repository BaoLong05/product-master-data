import type { ApiErrorBody } from './types'
import { t } from '../lib/i18n'

/** The API's stable error codes that have their own message (text key error.<code>). */
const knownErrors = new Set([
  'validation_failed',
  'duplicate_m_code',
  'version_conflict',
  'not_found',
  'invalid_credentials',
  'too_many_attempts',
  'forbidden',
  'unauthenticated',
  'invalid_csrf',
  'unsupported_image',
  'file_too_large',
  'invalid_workbook',
  'already_imported',
  'import_expired',
  'folder_not_allowed',
  'folder_not_found',
  'currency_in_use',
  'last_admin',
  'image_search_unavailable',
  'capture_expired',
])

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors: Record<string, string[]>

  constructor(status: number, body: ApiErrorBody | null) {
    const code = body?.code ?? (status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'unknown')
    super(knownErrors.has(code) ? t(`error.${code}`) : (body?.detail ?? t('error.server', { status })))
    this.status = status
    this.code = code
    this.fieldErrors = body?.errors ?? {}
  }
}

let csrfToken: string | null = null

async function getCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken
  const response = await fetch('/api/auth/csrf', { credentials: 'same-origin' })
  if (!response.ok) throw new ApiError(response.status, null)
  const body = (await response.json()) as { token: string }
  csrfToken = body.token
  return csrfToken
}

/** Forget the CSRF token, e.g. after sign-in/out rotates the session. */
export function resetCsrfToken() {
  csrfToken = null
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

async function send(path: string, { method = 'GET', body, signal }: RequestOptions, retried = false): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  let payload: BodyInit | undefined
  if (body instanceof FormData) {
    payload = body
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  if (method !== 'GET') headers['X-CSRF-TOKEN'] = await getCsrfToken()

  const response = await fetch(path, { method, headers, body: payload, signal, credentials: 'same-origin' })
  if (response.ok) return response

  const errorBody = await readError(response)
  // The antiforgery token is tied to the signed-in user; refresh it once.
  if (!retried && errorBody?.code === 'invalid_csrf') {
    resetCsrfToken()
    return send(path, { method, body, signal }, true)
  }
  throw new ApiError(response.status, errorBody)
}

async function readError(response: Response): Promise<ApiErrorBody | null> {
  try {
    return (await response.json()) as ApiErrorBody
  } catch {
    return null
  }
}

export async function apiJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(path, options)
  return (await response.json()) as T
}

export async function apiVoid(path: string, options: RequestOptions = {}): Promise<void> {
  await send(path, options)
}

export function toQueryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '' || value === false) continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}
