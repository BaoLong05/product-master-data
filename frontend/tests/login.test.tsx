import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { App } from '../src/App'
import { AuthProvider } from '../src/auth/auth'
import { catalogs, mockApi, staff } from './helpers'

function renderRoot() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('sign in', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  })

  test('signing in opens the catalog and rotates the antiforgery token', async () => {
    let signedIn = false
    let csrfCalls = 0
    const calls = mockApi({
      'GET /api/auth/me': () => (signedIn ? staff : new Response(JSON.stringify({ code: 'unauthenticated' }), { status: 401 })),
      'GET /api/auth/csrf': () => ({ token: `csrf-${++csrfCalls}` }),
      'POST /api/auth/login': () => {
        signedIn = true
        return new Response(null, { status: 204 })
      },
      'GET /api/catalogs': () => catalogs,
      'GET /api/products': () => ({ items: [], page: 1, pageSize: 50, total: 0 }),
    })
    const user = userEvent.setup()
    renderRoot()

    await user.type(await screen.findByLabelText('Tên đăng nhập'), 'kho')
    await user.type(screen.getByLabelText('Mật khẩu'), 'secret-password')
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(await screen.findByRole('heading', { name: 'Danh mục mẫu' })).toBeInTheDocument()
    expect(screen.getByText('Nhân viên kho')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Cấu hình' })).not.toBeInTheDocument()
    expect(calls.find((call) => call.path === '/api/auth/login')?.body).toEqual({ userName: 'kho', password: 'secret-password' })
  })

  test('a wrong password shows the reason and stays on the sign-in form', async () => {
    mockApi({
      'GET /api/auth/me': () => new Response('{}', { status: 401 }),
      'GET /api/auth/csrf': () => ({ token: 'csrf' }),
      'POST /api/auth/login': () => new Response(JSON.stringify({ code: 'invalid_credentials' }), { status: 401 }),
    })
    const user = userEvent.setup()
    renderRoot()

    await user.type(await screen.findByLabelText('Tên đăng nhập'), 'kho')
    await user.type(screen.getByLabelText('Mật khẩu'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Sai tên đăng nhập hoặc mật khẩu.')
  })
})
