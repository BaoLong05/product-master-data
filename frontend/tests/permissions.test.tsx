import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { App } from '../src/App'
import { AuthProvider } from '../src/auth/auth'
import { UsersPage } from '../src/pages/admin/UsersPage'
import type { CurrentUser, UserAccount } from '../src/api/types'
import { catalogs, mockApi, renderApp, staff } from './helpers'

function renderRoot(route: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const admin: CurrentUser = { id: 1, userName: 'admin', displayName: 'Quản trị', role: 'admin', permissions: [] }

function account(patch: Partial<UserAccount> = {}): UserAccount {
  return {
    id: 2,
    userName: 'kho',
    displayName: 'Nhân viên kho',
    role: 'staff',
    isActive: true,
    permissions: ['products.view'],
    createdAt: '2026-12-10T08:00:00Z',
    ...patch,
  }
}

describe('permissions', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  })

  test('entry-only staff land on the entry form and see only what they may open', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ ...staff, permissions: ['products.create'] }),
      'GET /api/catalogs': () => catalogs,
      'GET /api/products/next-codes': () => ({ mCode: 'TMP-111226-01', itemCode: null }),
    })
    renderRoot('/')

    expect(await screen.findByRole('heading', { name: 'Nhập mẫu mới' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Chính' })
    expect(within(nav).queryByRole('link', { name: 'Danh mục' })).not.toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Nhập mẫu' })).toBeInTheDocument()
    expect(within(nav).queryByText('Quản trị')).not.toBeInTheDocument()
  })

  test('a staff member with the import permission sees only that management page', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ ...staff, permissions: ['imports.excel'] }),
      'GET /api/admin/imports': () => [],
    })
    renderRoot('/admin/users')

    const nav = await screen.findByRole('navigation', { name: 'Chính' })
    expect(within(nav).getByRole('link', { name: 'Nhập Excel' })).toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Tài khoản' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Nhập dữ liệu từ Excel' })).toBeInTheDocument()
  })

  test('the admin ticks a permission and it is saved with the rest', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => admin,
      'GET /api/admin/users': () => [account(), account({ id: 1, userName: 'admin', displayName: 'Quản trị', role: 'admin', permissions: [] })],
      'GET /api/auth/csrf': () => ({ token: 't' }),
      'PUT /api/admin/users/2': () => account({ permissions: ['products.view', 'prices.view'] }),
    })
    const user = userEvent.setup()
    renderApp(<UsersPage />)

    await user.click(await screen.findByRole('checkbox', { name: 'Xem và nhập giá – kho' }))
    const put = calls.find((call) => call.method === 'PUT')!
    expect(put.body).toMatchObject({ role: 'staff', isActive: true, permissions: ['products.view', 'prices.view'] })

    // Admin rows cannot be changed: an admin always holds everything.
    expect(screen.getByRole('checkbox', { name: 'Xem và nhập giá – admin' })).toBeDisabled()
  })

  test('ticking "Sửa mẫu" brings "Xem mẫu" with it', async () => {
    const calls = mockApi({
      'GET /api/auth/me': () => admin,
      'GET /api/admin/users': () => [account({ permissions: [] })],
      'GET /api/auth/csrf': () => ({ token: 't' }),
      'PUT /api/admin/users/2': () => account(),
    })
    const user = userEvent.setup()
    renderApp(<UsersPage />)

    await user.click(await screen.findByRole('checkbox', { name: 'Sửa mẫu – kho' }))
    expect(calls.find((call) => call.method === 'PUT')!.body).toMatchObject({ permissions: ['products.edit', 'products.view'] })
  })
})
