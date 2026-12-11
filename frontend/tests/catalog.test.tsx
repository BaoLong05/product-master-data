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
})
