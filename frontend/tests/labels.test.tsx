import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { LabelPrintPage, SampleCard, toSheets } from '../src/pages/LabelPrintPage'
import type { LabelItem } from '../src/api/queries'
import { mockApi, renderApp } from './helpers'

const card = (id: number, extra: Partial<LabelItem> = {}): LabelItem => ({
  id,
  mCode: `AS-TMP-1109-${id}`,
  customerName: 'A.S.K VINA CO., LTD',
  itemCode: `AS-WL-${String(id).padStart(3, '0')}`,
  itemName: 'WOVEN LABEL - sample logo',
  productType: 'Woven Label',
  status: 'Sample',
  customerLetter: 'A',
  date: '2025-03-27',
  discName: null,
  ...extra,
})

describe('sample cards', () => {
  beforeEach(() => vi.unstubAllGlobals())

  test('eight to a sheet, with empty places kept at the start', () => {
    expect(toSheets([1, 2, 3], 0)).toEqual([[1, 2, 3, null, null, null, null, null]])
    const sheets = toSheets(Array.from({ length: 10 }, (_, i) => i + 1), 5)
    expect(sheets).toHaveLength(2)
    expect(sheets[0]).toEqual([null, null, null, null, null, 1, 2, 3])
    expect(sheets[1]).toEqual([4, 5, 6, 7, 8, 9, 10, null])
  })

  test('the disc code shows only when the item has one', () => {
    const { rerender } = render(<SampleCard item={card(1)} />)
    expect(screen.getByText('AS-WL-001')).toBeInTheDocument()
    expect(screen.getByText('27/03/2025')).toBeInTheDocument()
    expect(screen.queryByText('MÃ ĐĨA')).not.toBeInTheDocument()
    rerender(<SampleCard item={card(1, { discName: 'D-0457' })} />)
    expect(screen.getByText('MÃ ĐĨA')).toBeInTheDocument()
    expect(screen.getByText('D-0457')).toBeInTheDocument()
  })

  test('a whole company: untick cards, start further down the sheet, print', async () => {
    const calls = mockApi({
      'GET /api/products/labels': () => ({ customer: 'A.S.K VINA CO., LTD', items: Array.from({ length: 9 }, (_, i) => card(i + 1)) }),
    })
    const print = vi.fn()
    vi.stubGlobal('print', print)
    const user = userEvent.setup()
    renderApp(<LabelPrintPage />, { path: '/print/labels', route: '/print/labels?customer=A.S.K%20VINA%20CO.%2C%20LTD' })

    expect(await screen.findByRole('button', { name: 'In 9 phiếu · 2 tờ A4' })).toBeInTheDocument()
    expect(calls.find((call) => call.path === '/api/products/labels')!.url.searchParams.get('customer')).toBe('A.S.K VINA CO., LTD')
    expect(screen.getAllByRole('region', { name: /^Tờ/ })).toHaveLength(2)

    await user.click(screen.getByRole('checkbox', { name: /AS-WL-009/ }))
    expect(screen.getByText('Đã chọn 8/9 phiếu')).toBeInTheDocument()
    expect(screen.getAllByRole('region', { name: /^Tờ/ })).toHaveLength(1)

    await user.click(screen.getByRole('radio', { name: 'Ô 3' }))
    const sheets = screen.getAllByRole('region', { name: /^Tờ/ })
    expect(sheets).toHaveLength(2)
    expect(within(sheets[1]!).getAllByText(/^AS-WL-00[78]$/)).toHaveLength(2)

    await user.type(screen.getByPlaceholderText(/Lọc theo mã/), '005')
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(screen.getByText('Đã chọn 7/9 phiếu')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^In 7 phiếu/ }))
    expect(print).toHaveBeenCalled()
  })

  test('one item from its page', async () => {
    const calls = mockApi({ 'GET /api/products/labels': () => ({ customer: null, items: [card(42, { discName: 'DX-1' })] }) })
    renderApp(<LabelPrintPage />, { path: '/print/labels', route: '/print/labels?ids=42' })
    expect(await screen.findByRole('heading', { name: 'Phiếu AS-WL-042' })).toBeInTheDocument()
    expect(calls.find((call) => call.path === '/api/products/labels')!.url.searchParams.get('ids')).toBe('42')
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Quay lại/ })).toHaveAttribute('href', '/products/42')
    expect(screen.getByText('DX-1')).toBeInTheDocument()
  })
})
