import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { OrderReading } from '../src/ocr/readOrder'
import { ProductDetailPage } from '../src/pages/ProductDetailPage'
import { ProductFormPage } from '../src/pages/ProductFormPage'
import { catalogs, mockApi, product, renderApp, staff } from './helpers'

// jsdom has no canvas: stand in for the image helpers with ones that say what they did.
vi.mock('../src/lib/image', () => ({
  prepareImage: async (file: Blob) => file,
  rotateImage: async (image: Blob, degrees: number) => new Blob([`${await image.text()}>${degrees}`], { type: 'image/jpeg' }),
  rotateSavedImage: async (url: string, degrees: number) => new Blob([`${url}>${degrees}`], { type: 'image/jpeg' }),
}))

const readOrderPhoto = vi.fn<(photo: Blob) => Promise<OrderReading>>()
vi.mock('../src/ocr/readOrder', () => ({ readOrderPhoto: (photo: Blob) => readOrderPhoto(photo) }))
vi.mock('../src/ocr/engine', () => ({ warmUp: () => {} }))

const unreadable: OrderReading = {
  status: 'unrecognised',
  quality: { issues: [], metrics: { shortSide: 1920, sharpness: 2000, paper: 220 } },
  millis: 10,
}

function photo(id: number, kind: 'order' | 'sample') {
  return {
    id,
    kind,
    createdAt: '2026-12-10T08:00:00Z',
    thumbUrl: `/api/photos/${id}/thumb`,
    viewUrl: `/api/photos/${id}/view`,
    originalUrl: `/api/photos/${id}/original`,
  }
}

async function uploadedText(calls: ReturnType<typeof mockApi>, path: string) {
  const call = calls.find((entry) => entry.method === 'POST' && entry.path === path)
  expect(call).toBeDefined()
  return ((call!.body as FormData).get('file') as Blob).text()
}

describe('rotating photos', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    readOrderPhoto.mockReset()
    readOrderPhoto.mockResolvedValue(unreadable)
  })

  test('a new sample: both photos can be turned before saving, and the turned photos are uploaded', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/auth/csrf': () => ({ token: 'csrf-1' }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'AS-TMP-101226-01', itemCode: 'AS-WL-096' }),
      'POST /api/products': () => product(),
      'POST /api/products/7/photos/order': () => ({ id: 1 }),
      'POST /api/products/7/photos/sample': () => ({ id: 2 }),
    })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    // No photo yet: nothing to turn.
    await screen.findByLabelText('Chụp ảnh lệnh')
    expect(screen.queryByRole('button', { name: 'Xoay phải' })).not.toBeInTheDocument()

    await user.upload(screen.getByLabelText('Chụp ảnh lệnh'), new File(['lenh'], 'lenh.jpg', { type: 'image/jpeg' }))
    await user.upload(screen.getByLabelText('Chụp ảnh mẫu'), new File(['mau'], 'mau.jpg', { type: 'image/jpeg' }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Xoay phải' })).toHaveLength(2))
    await waitFor(() => expect(readOrderPhoto).toHaveBeenCalledTimes(1))

    const [orderRight, sampleRight] = screen.getAllByRole('button', { name: 'Xoay phải' })
    await user.click(orderRight!)
    await waitFor(() => expect(readOrderPhoto).toHaveBeenCalledTimes(2))
    // The order sheet is read again the right way up.
    expect(await readOrderPhoto.mock.calls[1]![0].text()).toBe('lenh>90')
    await user.click(screen.getAllByRole('button', { name: 'Xoay trái' })[1]!)
    await user.click(sampleRight!)
    await user.click(screen.getAllByRole('button', { name: 'Xoay trái' })[1]!)
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Xoay trái' })[1]).toBeEnabled())

    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })

    expect(await uploadedText(calls, '/api/products/7/photos/order')).toBe('lenh>90')
    expect(await uploadedText(calls, '/api/products/7/photos/sample')).toBe('mau>-90>90>-90')
  })

  test('a saved photo is turned and uploaded again from the item page', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/auth/csrf': () => ({ token: 'csrf-1' }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/7': () => product({ photos: { order: photo(11, 'order'), sample: photo(12, 'sample'), legacy: [] } } as never),
      'POST /api/products/7/photos/sample': () => photo(13, 'sample'),
    })
    const user = userEvent.setup()
    renderApp(<ProductDetailPage />, { path: '/products/:id', route: '/products/7' })

    await user.click((await screen.findAllByRole('button', { name: 'Xoay trái' }))[1]!)

    await waitFor(async () => expect(await uploadedText(calls, '/api/products/7/photos/sample')).toBe('/api/photos/12/original>-90'))
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/products/7/photos/order')).toBe(false)
  })

  test('someone who may only look at photos gets no rotate buttons', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ ...staff, permissions: ['products.view'] }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/7': () => product({ photos: { order: photo(11, 'order'), sample: photo(12, 'sample'), legacy: [] } } as never),
    })
    renderApp(<ProductDetailPage />, { path: '/products/:id', route: '/products/7' })

    await screen.findByAltText('Ảnh mẫu')
    expect(screen.queryByRole('button', { name: 'Xoay trái' })).not.toBeInTheDocument()
  })
})
