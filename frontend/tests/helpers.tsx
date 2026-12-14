import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router'
import { vi } from 'vitest'
import { AuthProvider } from '../src/auth/auth'
import type { Catalogs, CurrentUser, Product } from '../src/api/types'

export type Handler = (url: URL, init: RequestInit) => unknown

/** Route fetch calls to handlers keyed by "METHOD /path"; records every request. */
export function mockApi(handlers: Record<string, Handler>) {
  const calls: { method: string; path: string; url: URL; body: unknown }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'https://app.test')
    const method = init.method ?? 'GET'
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    calls.push({ method, path: url.pathname, url, body })
    const handler = handlers[`${method} ${url.pathname}`]
    if (!handler) return new Response(JSON.stringify({ code: 'not_found' }), { status: 404 })
    const result = handler(url, init)
    if (result instanceof Response) return result
    return new Response(JSON.stringify(result ?? {}), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

export const staff: CurrentUser = {
  id: 2,
  userName: 'kho',
  displayName: 'Nhân viên kho',
  role: 'staff',
  permissions: ['products.view', 'products.create', 'products.edit'],
}

export const catalogs: Catalogs = {
  customers: [{ id: 1, name: 'A.S.K VINA CO., LTD', codePrefix: 'AS', letter: 'A', isActive: true }],
  productTypes: [
    { id: 1, name: 'Woven Label', typeCode: 'WL', sortOrder: 1, isActive: true },
    { id: 2, name: 'Sticker', typeCode: 'ST', sortOrder: 2, isActive: true },
  ],
  itemNames: [{ id: 1, name: 'WOVEN LABEL', sortOrder: 1, isActive: true }],
  currencies: [
    { code: 'VND', name: 'Việt Nam đồng', decimals: 0, sortOrder: 1, isActive: true },
    { code: 'USD', name: 'US dollar', decimals: 4, sortOrder: 2, isActive: true },
  ],
}

export function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 7,
    version: 1,
    enteredAt: '2026-12-10T07:00:00Z',
    customerId: 1,
    customerName: 'A.S.K VINA CO., LTD',
    customerLetter: 'A',
    itemName: 'WOVEN LABEL',
    mCode: 'AS-TMP-101226-01',
    mCodeLegacyDuplicate: false,
    itemCode: 'AS-WL-096',
    productType: 'Woven Label',
    status: 'Sample',
    approved: null,
    sampleOrderRef: null,
    oldRegion: null,
    sampleSavedDate: '2026-12-10',
    po: null,
    productionOrderRef: null,
    note: null,
    printedAtText: null,
    discName: 'H-00553',
    soi: null,
    maso: null,
    denier: null,
    priceAmount: null,
    priceCurrency: null,
    region: 'C',
    quantity: null,
    legacyPicUrl: null,
    internalItem: null,
    request: null,
    photos: { order: null, sample: null, legacy: [] },
    createdAt: '2026-12-10T07:00:00Z',
    updatedAt: '2026-12-10T07:00:00Z',
    createdByName: 'Nhân viên kho',
    updatedByName: 'Nhân viên kho',
    ...overrides,
  }
}

export function renderApp(element: ReactElement, { path = '/', route = '/' } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <Routes>
            <Route path={path} element={element} />
            <Route path="*" element={<p>Trang khác</p>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
