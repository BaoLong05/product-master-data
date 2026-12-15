import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { CatalogPage } from '../src/pages/CatalogPage'
import { catalogs, mockApi, product, renderApp, staff } from './helpers'

function setMatchMedia(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

describe('catalog', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    // These tests look at the plain list of every item.
    localStorage.setItem('catalog.group.v1', JSON.stringify('all'))
  })

  test('desktop opens on the photo grid', async () => {
    setMatchMedia(false)
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products': () => ({ items: [product({ mCodeLegacyDuplicate: true })], page: 1, pageSize: 50, total: 1 }),
    })
    renderApp(<CatalogPage />)

    const tile = await screen.findByRole('link', { name: /AS-TMP-101226-01/ })
    expect(tile).toHaveAttribute('href', '/products/7')
    expect(within(tile).getByText('Trùng M.CODE')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  test('shows the sheet columns as a table with one row per item', async () => {
    setMatchMedia(false)
    localStorage.setItem('catalog.view.v1', JSON.stringify('table'))
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products': () => ({
        items: [
          product(),
          product({ id: 8, mCode: 'AS-TMP-100926-12', mCodeLegacyDuplicate: true, priceAmount: '1250000', priceCurrency: 'VND' }),
        ],
        page: 1,
        pageSize: 50,
        total: 2,
      }),
    })
    renderApp(<CatalogPage />)

    const table = await screen.findByRole('table')
    for (const header of ['DATE', 'Tên Công Ty', 'M.CODE', 'Item Code', 'Giá', 'PIC (Hình)']) {
      expect(within(table).getByRole('columnheader', { name: (name) => name.replace(/[▲▼]/g, '').trim() === header })).toBeInTheDocument()
    }
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(within(rows[2]!).getByText('Trùng')).toBeInTheDocument()
    expect(within(rows[2]!).getByText('1.250.000 VND')).toBeInTheDocument()
  })

  test('sorting and filters are sent to the API', async () => {
    setMatchMedia(false)
    localStorage.setItem('catalog.view.v1', JSON.stringify('table'))
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products': () => ({ items: [product()], page: 1, pageSize: 50, total: 1 }),
    })
    const user = userEvent.setup()
    renderApp(<CatalogPage />)

    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'M.CODE' }))
    await user.click(screen.getByRole('button', { name: 'M.CODE trùng' }))
    await user.click(screen.getByRole('button', { name: 'Bộ lọc' }))
    await user.type(screen.getByLabelText('Tên Đĩa'), 'H-005')
    await user.click(screen.getByRole('button', { name: 'Áp dụng' }))

    const last = calls.filter((call) => call.path === '/api/products').at(-1)!
    expect(last.url.searchParams.get('sort')).toBe('mCode')
    expect(last.url.searchParams.get('dir')).toBe('asc')
    expect(last.url.searchParams.get('duplicates')).toBe('true')
    expect(last.url.searchParams.get('f.discName')).toBe('H-005')
  })

  test('on a phone the items are shown as a list of cards', async () => {
    setMatchMedia(true)
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products': () => ({ items: [product()], page: 1, pageSize: 50, total: 1 }),
    })
    renderApp(<CatalogPage />)

    expect(await screen.findByRole('link', { name: /AS-TMP-101226-01/ })).toHaveAttribute('href', '/products/7')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  test('companies are shown as books, and opening one lists its items', async () => {
    setMatchMedia(false)
    localStorage.removeItem('catalog.group.v1')
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/folders': () => [
        { name: 'A.S.K VINA CO., LTD', itemCount: 12, lastEnteredAt: '2026-12-10T08:00:00Z', duplicateCount: 1, covers: ['/api/photos/1/thumb'] },
        { name: null, itemCount: 3, lastEnteredAt: null, duplicateCount: 0, covers: [] },
      ],
      'GET /api/products': () => ({ items: [product()], page: 1, pageSize: 50, total: 12 }),
    })
    const user = userEvent.setup()
    renderApp(<CatalogPage />)

    const book = await screen.findByRole('link', { name: /A\.S\.K VINA CO\., LTD/ })
    expect(book).toHaveAttribute('href', '/?customer=A.S.K%20VINA%20CO.%2C%20LTD')
    expect(within(book).getByText('12 mẫu')).toBeInTheDocument()
    expect(within(book).getByText('1 M.CODE trùng')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Chưa có khách hàng/ })).toHaveAttribute('href', '/?customer=__none__')
    expect(screen.getByText('2 công ty · 15 mẫu')).toBeInTheDocument()
    expect(calls.some((call) => call.path === '/api/products')).toBe(false)

    await user.type(screen.getByPlaceholderText('Tìm công ty…'), 'ask')
    await vi.waitFor(() => expect(calls.some((call) => call.path === '/api/products/folders' && call.url.searchParams.get('q') === 'ask')).toBe(true))

    await user.click(book)
    expect(await screen.findByRole('heading', { name: 'A.S.K VINA CO., LTD' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Tất cả công ty' })).toHaveAttribute('href', '/')
    await vi.waitFor(() =>
      expect(calls.some((call) => call.path === '/api/products' && call.url.searchParams.get('customer') === 'A.S.K VINA CO., LTD')).toBe(true),
    )
  })

  test('companies and items come 35 to a page', async () => {
    setMatchMedia(false)
    localStorage.removeItem('catalog.group.v1')
    const calls = mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/folders': () =>
        Array.from({ length: 40 }, (_, i) => ({ name: `CONG TY ${String(i + 1).padStart(2, '0')}`, itemCount: 1, lastEnteredAt: null, duplicateCount: 0, covers: [] })),
      'GET /api/products': () => ({ items: [product()], page: 1, pageSize: 35, total: 1 }),
    })
    const user = userEvent.setup()
    renderApp(<CatalogPage />)

    expect(await screen.findByRole('link', { name: /CONG TY 35/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CONG TY 36/ })).not.toBeInTheDocument()
    expect(screen.getByText('1–35 / 40 công ty')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Trang sau/ }))
    expect(await screen.findByRole('link', { name: /CONG TY 40/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CONG TY 01/ })).not.toBeInTheDocument()
    expect(screen.getByText('36–40 / 40 công ty')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Tất cả mẫu' }))
    await vi.waitFor(() => expect(calls.some((call) => call.path === '/api/products' && call.url.searchParams.get('pageSize') === '35')).toBe(true))
  })
})
