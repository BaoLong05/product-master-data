import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { dragCrop } from '../src/components/CropBox'
import { SearchPage, similarityPercent } from '../src/pages/SearchPage'
import { mockApi, product, renderApp, staff } from './helpers'

const readyStatus = { available: true, ready: true, indexed: 120, total: 120, failed: 0, indexing: false }

describe('search page', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    URL.createObjectURL = vi.fn(() => 'blob:picture')
    URL.revokeObjectURL = vi.fn()
  })

  test('a photo of a sample lists matching items that open the item', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/search/photo/status': () => readyStatus,
      'POST /api/auth/csrf': () => ({ token: 't' }),
      'GET /api/auth/csrf': () => ({ token: 't' }),
      'POST /api/search/photo': () => ({
        results: [
          { productId: 42, mCode: 'SH-WL-310', itemCode: 'WL-310', customerName: 'SHILLA BAGS', itemName: 'WOVEN LABEL', productType: 'Woven Label', photoId: 9, photoKind: 'sample', thumbUrl: '/api/photos/9/thumb', score: 0.93 },
          { productId: 43, mCode: 'SH-WL-311', itemCode: null, customerName: 'SHILLA BAGS', itemName: null, productType: null, photoId: 10, photoKind: 'order', thumbUrl: '/api/photos/10/thumb', score: 0.55 },
        ],
        status: readyStatus,
        elapsedMs: 120,
      }),
    })
    renderApp(<SearchPage />, { path: '/search', route: '/search' })

    expect(await screen.findByRole('button', { name: 'Chụp ảnh' , pressed: true })).toBeInTheDocument()
    const file = new File(['jpeg'], 'mau.jpg', { type: 'image/jpeg' })
    await userEvent.upload(screen.getByTestId('search-file'), file)

    const first = await screen.findByRole('link', { name: /SH-WL-310/ })
    expect(first).toHaveAttribute('href', '/products/42')
    expect(within(first).getByText('#1')).toBeInTheDocument()
    expect(within(first).getByText(`Giống ${similarityPercent(0.93)}%`)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /SH-WL-311/ })).toHaveAttribute('href', '/products/43')

    const search = calls.find((call) => call.method === 'POST' && call.path === '/api/search/photo')!
    expect(search.body).toBeInstanceOf(FormData)
    // The whole picture is searched first: no crop is sent.
    expect((search.body as FormData).get('cropX')).toBeNull()

    // Moving the box and searching again sends the box.
    const box = screen.getByRole('slider', { name: /Vùng tìm kiếm/ })
    box.focus()
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    await userEvent.click(screen.getByRole('button', { name: 'Tìm lại' }))
    await screen.findByRole('link', { name: /SH-WL-310/ })
    const again = calls.filter((call) => call.method === 'POST' && call.path === '/api/search/photo')[1]!
    expect(Number((again.body as FormData).get('cropW'))).toBeCloseTo(0.98, 2)
  })

  test('shows indexing progress and a missing model', async () => {
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/search/photo/status': () => ({ available: true, ready: true, indexed: 1200, total: 30000, failed: 0, indexing: true }),
    })
    const { unmount } = renderApp(<SearchPage />, { path: '/search', route: '/search' })
    expect(await screen.findByRole('progressbar', { name: 'Tiến độ chuẩn bị kho ảnh' })).toBeInTheDocument()
    expect(screen.getByText('1.200')).toBeInTheDocument()
    unmount()

    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/search/photo/status': () => ({ available: false, ready: false, indexed: 0, total: 0, failed: 0, indexing: false }),
    })
    renderApp(<SearchPage />, { path: '/search', route: '/search' })
    expect(await screen.findByText(/thiếu file mô hình/)).toBeInTheDocument()
  })

  test('keyword search lists items as you type', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/products': () => ({ items: [product()], page: 1, pageSize: 48, total: 1 }),
    })
    renderApp(<SearchPage />, { path: '/search', route: '/search?mode=keyword' })

    await userEvent.type(await screen.findByRole('searchbox', { name: 'Từ khóa' }), 'AS-TMP')
    const tile = await screen.findByRole('link', { name: /AS-TMP-101226-01/ })
    expect(tile).toHaveAttribute('href', '/products/7')
    expect(screen.getByText('1 item khớp.')).toBeInTheDocument()
    expect(calls.find((call) => call.path === '/api/products')!.url.searchParams.get('q')).toBe('AS-TMP')
  })

  test('the crop box stays inside the picture and keeps a minimum size', () => {
    const start = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }
    expect(dragCrop(start, 'move', 0.9, -0.5)).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 })
    const shrunk = dragCrop(start, 'se', -0.6, -0.6)
    expect(shrunk.w).toBeCloseTo(0.08)
    expect(shrunk.h).toBeCloseTo(0.08)
    const grown = dragCrop(start, 'nw', -0.5, -0.5)
    expect(grown).toEqual({ x: 0, y: 0, w: 0.6, h: 0.6 })
  })
})
