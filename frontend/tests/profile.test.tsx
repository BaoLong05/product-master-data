import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { AccountPage } from '../src/pages/AccountPage'
import { mockApi, renderApp, staff } from './helpers'

describe('my profile', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
  })

  test('name and contact details are saved', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => ({ ...staff, email: null, phone: null, avatarUrl: null }),
      'GET /api/auth/csrf': () => ({ token: 't' }),
      'PUT /api/auth/me': (_url, init) => ({ ...staff, ...JSON.parse(String(init.body)), avatarUrl: null }),
    })
    const user = userEvent.setup()
    renderApp(<AccountPage />, { path: '/account', route: '/account' })

    const name = await screen.findByLabelText('Tên hiển thị')
    expect(name).toHaveValue('Nhân viên kho')
    expect(screen.getByDisplayValue('kho')).toHaveAttribute('readonly')
    await user.clear(name)
    await user.type(name, 'Lan Anh')
    await user.type(screen.getByLabelText('Email'), 'lan@glory.vn')
    await user.type(screen.getByLabelText('Số điện thoại'), '0912 345 678')
    await user.click(screen.getByRole('button', { name: 'Lưu thông tin' }))

    expect(await screen.findByText('Đã lưu thông tin.')).toBeInTheDocument()
    const put = calls.find((call) => call.method === 'PUT' && call.path === '/api/auth/me')!
    expect(put.body).toEqual({ displayName: 'Lan Anh', email: 'lan@glory.vn', phone: '0912 345 678' })
  })

  test('a profile picture can be added and removed', async () => {
    let avatarUrl: string | null = null
    const calls = mockApi({
      'GET /api/auth/me': () => ({ ...staff, avatarUrl }),
      'GET /api/auth/csrf': () => ({ token: 't' }),
      'POST /api/auth/me/avatar': () => {
        avatarUrl = '/api/users/2/avatar?v=1'
        return { ...staff, avatarUrl }
      },
      'DELETE /api/auth/me/avatar': () => {
        avatarUrl = null
        return { ...staff, avatarUrl }
      },
    })
    const user = userEvent.setup()
    const { container } = renderApp(<AccountPage />, { path: '/account', route: '/account' })

    await screen.findByRole('button', { name: 'Thêm ảnh đại diện' })
    await user.upload(screen.getByTestId('avatar-file'), new File(['jpeg'], 'me.jpg', { type: 'image/jpeg' }))
    const picture = await screen.findByRole('button', { name: 'Đổi ảnh đại diện' })
    expect(calls.find((call) => call.method === 'POST' && call.path === '/api/auth/me/avatar')!.body).toBeInstanceOf(FormData)
    expect(picture).toBeInTheDocument()
    expect(container.querySelector('img.avatar-image')).toHaveAttribute('src', '/api/users/2/avatar?v=1')

    await user.click(screen.getByRole('button', { name: 'Xóa ảnh' }))
    expect(await screen.findByRole('button', { name: 'Thêm ảnh đại diện' })).toBeInTheDocument()
    expect(container.querySelector('img.avatar-image')).toBeNull()
  })
})
