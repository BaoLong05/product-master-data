import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { App } from '../src/App'
import type { OrderReading } from '../src/ocr/readOrder'
import { ProductFormPage } from '../src/pages/ProductFormPage'
import { catalogs, mockApi, product, renderApp, staff } from './helpers'

const readOrderPhoto = vi.fn<(photo: Blob) => Promise<OrderReading>>()
vi.mock('../src/ocr/readOrder', () => ({ readOrderPhoto: (photo: Blob) => readOrderPhoto(photo) }))
vi.mock('../src/ocr/engine', () => ({ warmUp: () => {} }))

const unrecognised: OrderReading = {
  status: 'unrecognised',
  quality: { issues: [], metrics: { shortSide: 1920, sharpness: 2000, paper: 220 } },
  millis: 10,
}

const later = '2099-01-01T00:00:00Z'

describe('taking photos with a paired phone', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    sessionStorage.clear()
    readOrderPhoto.mockReset()
    readOrderPhoto.mockResolvedValue(unrecognised)
  })

  test('the computer shows a QR code, and a photo taken on the phone lands in the form', async () => {
    // What the phone has sent so far, as the server reports it.
    let status = { phoneConnected: false, photos: {} as Record<string, number>, expiresAt: later }
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/auth/csrf': () => ({ token: 'csrf-1' }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'AS-TMP-101226-01', itemCode: 'AS-WL-096' }),
      'POST /api/products': () => product(),
      'POST /api/products/7/photos/order': () => ({ id: 1 }),
      'POST /api/phone-capture': () => ({ token: 'tok-1', expiresAt: later }),
      'GET /api/phone-capture/tok-1': () => status,
      'GET /api/phone-capture/tok-1/photos/order': () => new Response('from-phone', { status: 200, headers: { 'Content-Type': 'image/jpeg' } }),
    })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.click(await screen.findByRole('button', { name: 'Kết nối điện thoại' }))
    const qr = await screen.findByAltText('Mã QR để kết nối điện thoại')
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(screen.getByText(/\/phone\/tok-1$/)).toBeInTheDocument()
    expect(await screen.findByText('Đang chờ điện thoại quét mã…')).toBeInTheDocument()
    // jsdom runs on localhost: the person is warned the phone cannot reach that address.
    expect(screen.getByText(/đang mở trang bằng localhost/)).toBeInTheDocument()

    // Photos already waiting when the form opened are not taken in; only ones after the first check.
    await waitFor(() => expect(calls.some((call) => call.path === '/api/phone-capture/tok-1')).toBe(true))
    status = { phoneConnected: true, photos: { order: 1 }, expiresAt: later }
    expect(await screen.findByText(/Đã nhận ảnh lệnh từ điện thoại lúc/, undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByAltText('Mã QR để kết nối điện thoại')).not.toBeInTheDocument()
    expect(await screen.findByText('Chưa lưu')).toBeInTheDocument()
    await waitFor(() => expect(readOrderPhoto).toHaveBeenCalledTimes(1))
    expect(await readOrderPhoto.mock.calls[0]![0].text()).toBe('from-phone')

    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })
    const upload = calls.find((call) => call.method === 'POST' && call.path === '/api/products/7/photos/order')!
    expect(await ((upload.body as FormData).get('file') as Blob).text()).toBe('from-phone')

    // The pairing carries on to the next sample.
    await user.click(screen.getByRole('button', { name: 'Nhập mẫu tiếp' }))
    expect(await screen.findByText('Điện thoại đã kết nối. Ảnh chụp trên điện thoại sẽ tự hiện vào form này.')).toBeInTheDocument()

    // "Ngắt kết nối" ends the pairing on the server too.
    await user.click(screen.getByRole('button', { name: 'Ngắt kết nối' }))
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/phone-capture/tok-1')).toBe(true))
    expect(screen.getByRole('button', { name: 'Kết nối điện thoại' })).toBeInTheDocument()
  }, 15000)

  test('a pairing the server forgot asks for a new code', async () => {
    sessionStorage.setItem('phoneCapture.v1', JSON.stringify({ token: 'old', expiresAt: later }))
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'AS-TMP-101226-01', itemCode: 'AS-WL-096' }),
      'GET /api/phone-capture/old': () => new Response(JSON.stringify({ code: 'capture_expired' }), { status: 404 }),
    })
    renderApp(<ProductFormPage />)

    expect(await screen.findByText(/Kết nối với điện thoại đã hết hạn/)).toBeInTheDocument()
    expect(sessionStorage.getItem('phoneCapture.v1')).toBeNull()
  })

  test('the phone opens the link without signing in and sends a photo', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => new Response(JSON.stringify({ code: 'unauthenticated' }), { status: 401 }),
      'GET /api/auth/csrf': () => ({ token: 'csrf-anon' }),
      'GET /api/phone-capture/tok-1/phone': () => ({ ownerName: 'Nhân viên kho', expiresAt: later }),
      'POST /api/phone-capture/tok-1/phone/photos/sample': () => ({ sequence: 1 }),
    })
    const user = userEvent.setup()
    renderApp(<App />, { path: '/*', route: '/phone/tok-1' })

    expect(await screen.findByText('Ảnh chụp ở đây sẽ hiện ngay trên máy tính của Nhân viên kho.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đăng nhập' })).not.toBeInTheDocument()

    await user.upload(screen.getByLabelText('Chụp ảnh mẫu'), new File(['mau'], 'mau.jpg', { type: 'image/jpeg' }))
    expect(await screen.findByText(/Đã gửi lúc/)).toBeInTheDocument()
    const upload = calls.find((call) => call.method === 'POST' && call.path === '/api/phone-capture/tok-1/phone/photos/sample')!
    expect(await ((upload.body as FormData).get('file') as Blob).text()).toBe('mau')
  })

  test('an expired link tells the phone to scan a new code', async () => {
    mockApi({
      'GET /api/auth/me': () => new Response(JSON.stringify({ code: 'unauthenticated' }), { status: 401 }),
      'GET /api/phone-capture/gone/phone': () => new Response(JSON.stringify({ code: 'capture_expired' }), { status: 404 }),
    })
    renderApp(<App />, { path: '/*', route: '/phone/gone' })

    expect(await screen.findByText(/Mã QR đã hết hạn/)).toBeInTheDocument()
  })
})
