import type { ApiErrorBody } from './types'

/** Vietnamese messages for the API's stable error codes. */
const errorMessages: Record<string, string> = {
  validation_failed: 'Dữ liệu chưa hợp lệ. Kiểm tra các ô được đánh dấu.',
  duplicate_m_code: 'M.CODE này đã tồn tại. Hãy nhập mã khác hoặc để trống để hệ thống tự sinh.',
  version_conflict: 'Item vừa được người khác sửa. Tải lại trang rồi thử lại.',
  not_found: 'Không tìm thấy dữ liệu.',
  invalid_credentials: 'Sai tên đăng nhập hoặc mật khẩu.',
  too_many_attempts: 'Đăng nhập sai quá nhiều lần. Chờ 1 phút rồi thử lại.',
  forbidden: 'Tài khoản của bạn không có quyền làm việc này.',
  unauthenticated: 'Phiên đăng nhập đã hết. Đăng nhập lại.',
  invalid_csrf: 'Phiên làm việc đã cũ. Tải lại trang rồi thử lại.',
  unsupported_image: 'Ảnh không đọc được. Chỉ nhận ảnh JPG, PNG, HEIC hoặc WebP.',
  file_too_large: 'File quá lớn.',
  invalid_workbook: 'File Excel không đọc được hoặc thiếu sheet DATA.',
  already_imported: 'File này đã được nhập trước đó.',
  import_expired: 'Phiên xem trước đã hết hạn. Tải file lên lại.',
  folder_not_allowed: 'Thư mục này nằm ngoài thư mục được phép quét.',
  folder_not_found: 'Không tìm thấy thư mục.',
  currency_in_use: 'Loại tiền đang được dùng; chỉ có thể ẩn.',
  last_admin: 'Phải còn ít nhất một tài khoản admin đang hoạt động.',
  image_search_unavailable: 'Tìm bằng ảnh chưa bật trên máy chủ (thiếu file mô hình).',
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors: Record<string, string[]>

  constructor(status: number, body: ApiErrorBody | null) {
    const code = body?.code ?? (status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'unknown')
    super(errorMessages[code] ?? body?.detail ?? `Lỗi máy chủ (${status}). Thử lại sau.`)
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
