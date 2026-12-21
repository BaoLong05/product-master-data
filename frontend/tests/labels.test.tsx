import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { LabelPrintPage, SampleCard, toSheets } from '../src/pages/LabelPrintPage'
import type { LabelItem } from '../src/api/queries'
import { mockApi, product, renderApp } from './helpers'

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

  test('a whole company: print all, or switch to choosing items; start further down the sheet', async () => {
    const calls = mockApi({
      'GET /api/products/labels': () => ({ customer: 'A.S.K VINA CO., LTD', items: Array.from({ length: 9 }, (_, i) => card(i + 1)) }),
    })
    const print = vi.fn()
    vi.stubGlobal('print', print)
    const user = userEvent.setup()
    renderApp(<LabelPrintPage />, { path: '/print/labels', route: '/print/labels?customer=A.S.K%20VINA%20CO.%2C%20LTD' })

    expect(await screen.findByRole('button', { name: 'In 9 phiếu · 2 tờ A4' })).toBeInTheDocument()
    expect(calls.find((call) => call.path === '/api/products/labels')!.url.searchParams.getAll('customer')).toEqual(['A.S.K VINA CO., LTD'])
    expect(screen.getAllByRole('region', { name: /^Tờ/ })).toHaveLength(2)
    // "In toàn bộ" is the default: no item list to tick.
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Chọn item' }))
    expect(screen.getByText('Đã chọn 0/9 phiếu')).toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /AS-WL-001/ }))
    await user.click(screen.getByRole('checkbox', { name: /AS-WL-002/ }))
    expect(screen.getByText('In 2/9 phiếu')).toBeInTheDocument()
    expect(screen.getAllByRole('region', { name: /^Tờ/ })).toHaveLength(1)

    await user.type(screen.getByPlaceholderText(/Lọc theo mã/), '00')
    await user.click(screen.getByRole('button', { name: 'Chọn hết' }))
    expect(screen.getByText('Đã chọn 9/9 phiếu')).toBeInTheDocument()
    await user.clear(screen.getByPlaceholderText(/Lọc theo mã/))
    await user.type(screen.getByPlaceholderText(/Lọc theo mã/), '005')
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(screen.getByText('Đã chọn 8/9 phiếu')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Ô 3' }))
    expect(screen.getAllByRole('region', { name: /^Tờ/ })).toHaveLength(2)

    // Back to the whole company.
    await user.click(screen.getByRole('button', { name: 'In toàn bộ' }))
    await user.click(screen.getByRole('button', { name: /^In 9 phiếu/ }))
    expect(print).toHaveBeenCalled()
  })

  test('several companies and single items in one print run', async () => {
    const ask = 'A.S.K VINA CO., LTD'
    const shilla = 'SHILLA BAGS'
    const calls = mockApi({
      'GET /api/products/labels': (url) => {
        const items: LabelItem[] = []
        if (url.searchParams.getAll('customer').includes(ask)) items.push(card(1), card(2))
        if (url.searchParams.getAll('customer').includes(shilla)) items.push(card(10, { customerName: shilla, itemCode: 'SH-010' }))
        if (url.searchParams.get('ids')?.split(',').includes('77')) items.push(card(77, { customerName: 'GLORY', itemCode: 'GL-077' }))
        return { customer: null, items }
      },
      'GET /api/products/folders': () => [
        { name: ask, itemCount: 2, lastEnteredAt: null, duplicateCount: 0, covers: [] },
        { name: shilla, itemCount: 1, lastEnteredAt: null, duplicateCount: 0, covers: [] },
      ],
      'GET /api/products': () => ({ items: [{ ...product(), id: 77, itemCode: 'GL-077', customerName: 'GLORY', itemName: 'TAG' }], page: 1, pageSize: 10, total: 1 }),
    })
    const user = userEvent.setup()
    renderApp(<LabelPrintPage />, { path: '/print/labels', route: '/print/labels' })

    // Opened from the catalog with nothing chosen yet.
    expect(await screen.findByRole('heading', { name: 'Chọn phiếu để in' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: `Thêm ${ask}` }))
    expect(await screen.findByRole('button', { name: 'In 2 phiếu · 1 tờ A4' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: `Thêm ${shilla}` }))
    expect(await screen.findByRole('button', { name: 'In 3 phiếu · 1 tờ A4' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `${ask}: Đã thêm` })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Item' }))
    await user.type(screen.getByPlaceholderText(/Tìm theo mã/), 'GL')
    await user.click(await screen.findByRole('button', { name: 'Thêm GL-077' }))
    expect(await screen.findByRole('heading', { name: '3 công ty · 4 phiếu' })).toBeInTheDocument()
    const last = calls.filter((call) => call.path === '/api/products/labels').at(-1)!
    expect(last.url.searchParams.getAll('customer')).toEqual([ask, shilla])
    expect(last.url.searchParams.get('ids')).toBe('77')

    // Each company decides for itself; one can be dropped from the run.
    await user.click(within(screen.getByRole('listitem', { name: ask })).getByRole('button', { name: 'Chọn item' }))
    await user.click(screen.getByRole('checkbox', { name: /AS-WL-002/ }))
    expect(screen.getByRole('button', { name: 'In 3 phiếu · 1 tờ A4' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: `Bỏ ${shilla} khỏi danh sách in` }))
    expect(await screen.findByRole('button', { name: 'In 2 phiếu · 1 tờ A4' })).toBeInTheDocument()
    expect(calls.filter((call) => call.path === '/api/products/labels').at(-1)!.url.searchParams.getAll('customer')).toEqual([ask])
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
