import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { CatalogPage } from '../src/pages/CatalogPage'
import { catalogs, mockApi, product, renderApp, staff } from './helpers'

const company = 'A.S.K VINA CO., LTD'
const items = [
  product({ id: 7, mCode: 'AS-TMP-01', itemCode: 'AS-WL-001' }),
  product({ id: 8, mCode: 'AS-TMP-02', itemCode: 'AS-WL-002' }),
  product({ id: 9, mCode: 'AS-TMP-03', itemCode: 'AS-WL-003' }),
]

function setup(view: 'grid' | 'table') {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  localStorage.setItem('catalog.view.v1', JSON.stringify(view))
  mockApi({
    'GET /api/auth/me': () => staff,
    'GET /api/catalogs': () => catalogs,
    'GET /api/products': () => ({ items, page: 1, pageSize: 50, total: 3 }),
  })
  renderApp(<CatalogPage />, { route: `/?customer=${encodeURIComponent(company)}` })
}

describe('printing cards from a company page', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  test('the print button offers the whole company or ticking items', async () => {
    setup('grid')
    const user = userEvent.setup()
    await user.click(await screen.findByText('In phiếu cả công ty'))
    expect(screen.getByRole('link', { name: /In toàn bộ/ })).toHaveAttribute('href', `/print/labels?customer=${encodeURIComponent(company)}`)
    expect(screen.getByRole('link', { name: /In toàn bộ/ })).toHaveTextContent('3 phiếu')

    await user.click(screen.getByRole('button', { name: /Chọn item để in/ }))
    const bar = screen.getByRole('region', { name: 'Chọn item để in' })
    expect(within(bar).getByRole('button', { name: 'In 0 phiếu đã chọn' })).toBeDisabled()

    // Tiles tick instead of opening the item.
    await user.click(screen.getByRole('checkbox', { name: 'AS-WL-003' }))
    await user.click(screen.getByRole('checkbox', { name: 'AS-WL-001' }))
    expect(within(bar).getByText('Đã chọn 2 item để in')).toBeInTheDocument()
    expect(within(bar).getByRole('link', { name: 'In 2 phiếu đã chọn' })).toHaveAttribute('href', '/print/labels?ids=9,7')

    await user.click(within(bar).getByRole('button', { name: 'Chọn cả trang này' }))
    expect(within(bar).getByText('Đã chọn 3 item để in')).toBeInTheDocument()
    await user.click(within(bar).getByRole('button', { name: 'Huỷ' }))
    expect(screen.queryByRole('region', { name: 'Chọn item để in' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /AS-TMP-0/ })).toHaveLength(3)
  })

  test('in the table, a row click ticks the item while choosing', async () => {
    setup('table')
    const user = userEvent.setup()
    await user.click(await screen.findByText('In phiếu cả công ty'))
    await user.click(screen.getByRole('button', { name: /Chọn item để in/ }))
    await user.click(screen.getByRole('cell', { name: 'AS-TMP-02' }))
    expect(screen.getByRole('checkbox', { name: 'AS-WL-002' })).toBeChecked()
    expect(screen.getByRole('link', { name: 'In 1 phiếu đã chọn' })).toHaveAttribute('href', '/print/labels?ids=8')
  })
})
