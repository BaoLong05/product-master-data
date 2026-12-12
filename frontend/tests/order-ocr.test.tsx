import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { OrderReading } from '../src/ocr/readOrder'
import { ProductFormPage } from '../src/pages/ProductFormPage'
import { catalogs, mockApi, renderApp, staff } from './helpers'

const readOrderPhoto = vi.fn<(photo: Blob) => Promise<OrderReading>>()
vi.mock('../src/ocr/readOrder', () => ({ readOrderPhoto: (photo: Blob) => readOrderPhoto(photo) }))
vi.mock('../src/ocr/engine', () => ({ warmUp: () => {} }))

const quality = { issues: [], metrics: { shortSide: 1920, sharpness: 2000, paper: 220 } }

function read(fields: Extract<OrderReading, { status: 'read' }>['fields']): OrderReading {
  return {
    status: 'read',
    template: { id: 'lenh-san-xuat', title: 'LỆNH SẢN XUẤT', anchors: [], zones: {} },
    fields,
    quality,
    millis: 1200,
  }
}

const photo = () => new File([new Uint8Array([1, 2, 3])], 'lenh.jpg', { type: 'image/jpeg' })

function field(label: string) {
  return screen.getByText(label, { selector: '.field-label' }).closest('.field') as HTMLElement
}

describe('reading the order sheet photo', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    readOrderPhoto.mockReset()
    mockApi({
      'GET /api/auth/me': () => staff,
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'AS-TMP-111226-01', itemCode: null }),
    })
  })

  test('fills the empty fields, marks the doubtful ones and can be undone', async () => {
    readOrderPhoto.mockResolvedValue(
      read({
        customer: { value: 'A.S.K VINA CO., LTD', certainty: 'high', raw: 'A.S.K VINA CO., LTD' },
        itemName: { value: 'SAMPLE MR KIM 9-3_DUKE_HANG TAG_1', certainty: 'low', raw: '' },
        date: { value: '2026-03-09', certainty: 'high', raw: '9-3-2026' },
      }),
    )
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    expect(await screen.findByText('Đã đọc lệnh mẫu LỆNH SẢN XUẤT')).toBeInTheDocument()
    expect(screen.getByText(/Điền 3 ô, 1 ô tô vàng cần kiểm tra lại/)).toBeInTheDocument()
    expect(within(field('Customer')).getByRole('combobox')).toHaveValue('A.S.K VINA CO., LTD')
    expect(field('Customer')).toHaveClass('ocr-high')
    expect(within(field('Item Name')).getByRole('combobox')).toHaveValue('SAMPLE MR KIM 9-3_DUKE_HANG TAG_1')
    expect(field('Item Name')).toHaveClass('ocr-low')
    expect(within(field('Item Name')).getByText('Đọc từ ảnh lệnh. Chưa chắc: kiểm tra lại.')).toBeInTheDocument()
    expect(screen.getByLabelText('Ngày lưu mẫu')).toHaveValue('2026-03-09')

    // Correcting a field clears its mark.
    await user.type(within(field('Item Name')).getByRole('combobox'), 'X')
    expect(field('Item Name')).not.toHaveClass('ocr-low')

    await user.click(screen.getByRole('button', { name: 'Bỏ kết quả đọc' }))
    expect(within(field('Customer')).getByRole('combobox')).toHaveValue('')
    expect(screen.getByLabelText('Ngày lưu mẫu')).toHaveValue('')
  })

  test('a LENH SAMPLE sheet is a woven label unless its item name says otherwise', async () => {
    readOrderPhoto.mockResolvedValue({
      ...read({ itemName: { value: 'hansen label_H-01211-HH_HELLY HANSEN_1', certainty: 'high', raw: '' } }),
      template: { id: 'lenh-sample', title: 'LENH SAMPLE (Glorytex)', anchors: [], zones: {}, defaultProductType: 'Woven Label' },
    } as OrderReading)
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    await screen.findByText('Đã đọc lệnh mẫu LENH SAMPLE (Glorytex)')
    expect(screen.getByLabelText('Product Type')).toHaveValue('Woven Label')
    expect(screen.getByText('Mặc định của mẫu LENH SAMPLE (Glorytex).')).toBeInTheDocument()
  })

  test('the type named in the item name is chosen', async () => {
    readOrderPhoto.mockResolvedValue(read({ itemName: { value: 'SAMPLE MR KIM_STICKER_1', certainty: 'high', raw: '' } }))
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    await screen.findByText('Đã đọc lệnh mẫu LỆNH SẢN XUẤT')
    expect(screen.getByLabelText('Product Type')).toHaveValue('Sticker')
  })

  test('never overwrites what the person already typed', async () => {
    readOrderPhoto.mockResolvedValue(read({ itemName: { value: 'FROM PHOTO', certainty: 'high', raw: '' } }))
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await screen.findByPlaceholderText('Gõ để tìm hoặc nhập khách mới')
    const itemName = within(field('Item Name')).getByRole('combobox')
    await user.type(itemName, 'TYPED')
    await user.upload(screen.getByLabelText('Chụp ảnh lệnh'), photo())

    expect(await screen.findByText(/Không có ô trống nào cần điền/)).toBeInTheDocument()
    expect(itemName).toHaveValue('TYPED')
  })

  test('a customer read with small mistakes is matched to the catalogue but left to check', async () => {
    readOrderPhoto.mockResolvedValue(read({ customer: { value: 'A.S.K VlNA C0 LT', certainty: 'high', raw: '' } }))
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    await screen.findByText('Đã đọc lệnh mẫu LỆNH SẢN XUẤT')
    expect(within(field('Customer')).getByRole('combobox')).toHaveValue('A.S.K VINA CO., LTD')
    expect(field('Customer')).toHaveClass('ocr-low')
  })

  test('a blurred photo asks for a retake instead of filling anything', async () => {
    readOrderPhoto.mockResolvedValue({
      ...read({ itemName: { value: 'GARBAGE', certainty: 'low', raw: '' } }),
      quality: { issues: ['blurry'], metrics: { shortSide: 1920, sharpness: 80, paper: 210 } },
    } as OrderReading)
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    expect(await screen.findByRole('alert')).toHaveTextContent('Ảnh bị mờ')
    expect(within(field('Item Name')).getByRole('combobox')).toHaveValue('')
  })

  test('a page that is not one of the two forms says so', async () => {
    readOrderPhoto.mockResolvedValue({ status: 'unrecognised', quality, millis: 600 })
    const user = userEvent.setup()
    renderApp(<ProductFormPage />)

    await user.upload(await screen.findByLabelText('Chụp ảnh lệnh'), photo())

    expect(await screen.findByRole('alert')).toHaveTextContent('Không nhận ra mẫu lệnh')
  })
})
