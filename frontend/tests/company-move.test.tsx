import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { LabelItem } from '../src/api/queries'
import type { CurrentUser } from '../src/api/types'
import { CompanyMovePage } from '../src/pages/CompanyMovePage'
import { catalogs, mockApi, renderApp, staff } from './helpers'

const item = (id: number, customerName: string, code: string): LabelItem => ({
  id,
  mCode: `${code}-M`,
  customerName,
  itemCode: code,
  itemName: `ITEM ${id}`,
  productType: 'Woven Label',
  status: 'Sample',
  customerLetter: customerName[0]!,
  date: '2025-03-27',
  discName: null,
})

const manager: CurrentUser = { ...staff, permissions: [...staff.permissions, 'catalogs.manage'] }
const shilla = 'SHILLA BAGS'
const shillaVn = 'SHILLA VN'
const withTwo = { ...catalogs, customers: [...catalogs.customers, { id: 2, name: shilla, codePrefix: 'SH', letter: 'S', isActive: true }] }

function api(user: CurrentUser = manager) {
  return mockApi({
    'GET /api/auth/me': () => user,
    'GET /api/auth/csrf': () => ({ token: 'csrf-1' }),
    'GET /api/catalogs': () => withTwo,
    'GET /api/products/folders': () => [
      { name: shilla, itemCount: 2, lastEnteredAt: null, duplicateCount: 0, covers: [] },
      { name: shillaVn, itemCount: 1, lastEnteredAt: null, duplicateCount: 0, covers: [] },
    ],
    'GET /api/products/labels': (url) => ({
      customer: null,
      items: [
        ...(url.searchParams.getAll('customer').includes(shillaVn) ? [item(7, shillaVn, 'SV-001')] : []),
        ...(url.searchParams.getAll('customer').includes(shilla) ? [item(1, shilla, 'SH-001'), item(2, shilla, 'SH-002')] : []),
      ],
    }),
    'POST /api/products/move-customer': (_url, init) => {
      const body = JSON.parse(String(init.body)) as { newCustomer: { name: string } | null }
      return { moved: 2, customerId: 9, customerName: body.newCustomer?.name ?? shilla, hidden: [shillaVn] }
    },
  })
}

describe('merge and split companies', () => {
  beforeEach(() => vi.unstubAllGlobals())

  test('merge: a whole company goes into an existing one, after a confirmation', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderApp(<CompanyMovePage />, { path: '/companies/move', route: `/companies/move?from=${encodeURIComponent(shillaVn)}` })

    expect(await screen.findByText('Chuyển 1/1 item')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Chuyển 1 item' })).toBeDisabled() // no target yet
    await user.click(await screen.findByRole('radio', { name: /SHILLA BAGS/ }))
    expect(screen.getByText('Sẽ chuyển 1 item sang SHILLA BAGS.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Chuyển 1 item' }))
    await user.click(screen.getByRole('button', { name: 'Xác nhận chuyển 1 item sang SHILLA BAGS' }))

    expect(await screen.findByRole('heading', { name: 'Đã chuyển 2 item sang SHILLA BAGS' })).toBeInTheDocument()
    expect(screen.getByText('Đã ẩn công ty không còn item: SHILLA VN.')).toBeInTheDocument()
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products/move-customer')!
    expect(post.body).toEqual({ fromCustomers: [shillaVn], ids: [], toCustomerId: 2, newCustomer: null, hideEmptied: true })
    expect(screen.getByRole('link', { name: 'Mở SHILLA BAGS' })).toHaveAttribute('href', `/?customer=${encodeURIComponent(shilla)}`)
  })

  test('split: chosen items go to a new company with a suggested prefix', async () => {
    const calls = api()
    const user = userEvent.setup()
    renderApp(<CompanyMovePage />, { path: '/companies/move', route: `/companies/move?from=${encodeURIComponent(shilla)}` })

    const group = await screen.findByRole('listitem', { name: shilla })
    await user.click(within(group).getByRole('button', { name: 'Chọn item' }))
    await user.click(await screen.findByRole('checkbox', { name: /SH-002/ }))
    expect(within(group).getByText('Chuyển 1/2 item')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Công ty mới' }))
    await user.type(screen.getByLabelText('Tên công ty mới'), 'Glory Vina')
    expect(screen.getByLabelText('Tiền tố mã')).toHaveValue('GL')
    expect(screen.getByLabelText('Chữ HỌC')).toHaveValue('G')
    await user.click(screen.getByRole('checkbox', { name: /Ẩn công ty cũ/ }))

    await user.click(screen.getByRole('button', { name: 'Chuyển 1 item' }))
    await user.click(screen.getByRole('button', { name: 'Xác nhận chuyển 1 item sang Glory Vina' }))
    await screen.findByRole('heading', { name: /Đã chuyển/ })
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products/move-customer')!
    expect(post.body).toEqual({
      fromCustomers: [],
      ids: [2],
      toCustomerId: null,
      newCustomer: { name: 'Glory Vina', codePrefix: 'GL', letter: 'G' },
      hideEmptied: false,
    })
  })

  test('merging two companies: add the second one from the search', async () => {
    api()
    const user = userEvent.setup()
    renderApp(<CompanyMovePage />, { path: '/companies/move', route: '/companies/move' })

    expect(await screen.findByText('Thêm một hoặc nhiều công ty cần gộp hoặc tách.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: `Thêm ${shilla}` }))
    await user.click(await screen.findByRole('button', { name: `Thêm ${shillaVn}` }))
    expect(await screen.findByRole('listitem', { name: shillaVn })).toBeInTheDocument()
    expect(await screen.findByText('Chuyển 2/2 item')).toBeInTheDocument()
  })

  test('without the catalogue permission a new company cannot be made here', async () => {
    api(staff)
    const user = userEvent.setup()
    renderApp(<CompanyMovePage />, { path: '/companies/move', route: `/companies/move?from=${encodeURIComponent(shilla)}` })
    await user.click(await screen.findByRole('button', { name: 'Công ty mới' }))
    expect(screen.getByText(/cần quyền "Cấu hình danh mục"/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Tên công ty mới')).not.toBeInTheDocument()
  })
})
