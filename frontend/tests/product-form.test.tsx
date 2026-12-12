import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { ProductFormPage } from '../src/pages/ProductFormPage'
import { catalogs, mockApi, product, renderApp, staff } from './helpers'

describe('new sample form', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  function setup(extra: Record<string, () => unknown> = {}) {
    return mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/auth/csrf': () => ({ token: 'csrf-1' }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'AS-TMP-101226-01', itemCode: 'AS-WL-096' }),
      'POST /api/products': () => product(),
      ...extra,
    })
  }

  test('product type is required, and an item name that names a type picks it', async () => {
    const calls = setup()
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.click(await screen.findByRole('button', { name: 'Lưu mẫu' }))
    expect(await screen.findByText(/Chọn Product Type/)).toBeInTheDocument()
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/products')).toBe(false)

    await user.type(screen.getByLabelText('Item Name'), 'SAMPLE_STICKER BOX_1')
    expect(screen.getByLabelText('Product Type')).toHaveValue('Sticker')
    expect(screen.getByText('Tự chọn theo Item Name.')).toBeInTheDocument()

    // Once the person picks a type themselves, typing no longer changes it.
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.type(screen.getByLabelText('Item Name'), ' STICKER')
    expect(screen.getByLabelText('Product Type')).toHaveValue('Woven Label')
  })

  test('shows the codes that will be assigned and saves without any required field', async () => {
    const calls = setup()
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.type(await screen.findByPlaceholderText('Gõ để tìm hoặc nhập khách mới'), 'A.S.K VINA CO., LTD')
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    expect(await screen.findByText('Để trống sẽ cấp: AS-TMP-101226-01')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))

    expect(await screen.findByRole('heading', { name: 'Đã lưu mẫu' })).toBeInTheDocument()
    expect(screen.getByText('AS-WL-096')).toBeInTheDocument()
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products')!
    expect(post.body).toMatchObject({ customerId: 1, newCustomer: null, customerLetter: 'A', mCode: null, productType: 'Woven Label', status: 'Sample', region: 'C' })
  })

  test('a new customer gets a suggested, editable code prefix', async () => {
    const calls = setup()
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.type(await screen.findByPlaceholderText('Gõ để tìm hoặc nhập khách mới'), 'Công ty Đức Thành')
    const prefix = screen.getByLabelText('Tiền tố mã (khách mới)')
    expect(prefix).toHaveValue('DU')
    await user.clear(prefix)
    await user.type(prefix, 'dt')
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))

    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products')!
    expect(post.body).toMatchObject({ customerId: null, newCustomer: { name: 'Công ty Đức Thành', codePrefix: 'DT' }, customerLetter: 'D' })
  })

  test('without the price permission the price is not on the form', async () => {
    const calls = setup()
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await screen.findByPlaceholderText('Gõ để tìm hoặc nhập khách mới')
    expect(screen.queryByLabelText('Số tiền')).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products')!
    expect(post.body).toMatchObject({ priceAmount: null, priceCurrency: null })
  })

  test('price needs a currency and is sent as a decimal string', async () => {
    const calls = setup({ 'GET /api/auth/me': () => ({ ...staff, permissions: [...staff.permissions, 'prices.view'] }) })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.type(await screen.findByLabelText('Số tiền'), '0,035')
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    expect(await screen.findByText('Chọn loại tiền.')).toBeInTheDocument()
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/products')).toBe(false)

    await user.selectOptions(screen.getByLabelText('Loại tiền'), 'USD')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })
    const post = calls.find((call) => call.method === 'POST' && call.path === '/api/products')!
    expect(post.body).toMatchObject({ priceAmount: '0.035', priceCurrency: 'USD' })
  })

  test('a duplicate M.CODE from the server is shown on the M.CODE field', async () => {
    setup({
      'POST /api/products': () =>
        new Response(JSON.stringify({ code: 'duplicate_m_code' }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
    })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.type(await screen.findByLabelText('M.CODE'), 'AS-TMP-110926-02')
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))

    await waitFor(() => expect(screen.getAllByText(/M.CODE này đã tồn tại/).length).toBeGreaterThan(0))
    expect(screen.queryByRole('heading', { name: 'Đã lưu mẫu' })).not.toBeInTheDocument()
  })

  test('photos chosen before saving are uploaded to the new item', async () => {
    const calls = setup({ 'POST /api/products/7/photos/order': () => ({ id: 1 }) })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    const file = new File(['jpeg-bytes'], 'lenh.jpg', { type: 'image/jpeg' })
    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), file)
    expect(await screen.findByText('Chưa lưu')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))

    await screen.findByRole('heading', { name: 'Đã lưu mẫu' })
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/products/7/photos/order')).toBe(true)
    expect(calls.some((call) => call.path === '/api/products/7/photos/sample')).toBe(false)
  })

  test('"Nhập mẫu tiếp" keeps the customer and clears item-specific fields', async () => {
    setup()
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.type(await screen.findByPlaceholderText('Gõ để tìm hoặc nhập khách mới'), 'A.S.K VINA CO., LTD')
    await user.type(screen.getByLabelText('Tên Đĩa'), 'H-00553')
    await user.selectOptions(screen.getByLabelText('Product Type'), 'Woven Label')
    await user.click(screen.getByRole('button', { name: 'Lưu mẫu' }))
    await user.click(await screen.findByRole('button', { name: 'Nhập mẫu tiếp' }))

    expect(screen.getByPlaceholderText('Gõ để tìm hoặc nhập khách mới')).toHaveValue('A.S.K VINA CO., LTD')
    expect(screen.getByLabelText('Tên Đĩa')).toHaveValue('')
  })
})
