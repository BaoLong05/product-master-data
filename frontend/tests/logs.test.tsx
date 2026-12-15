import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { browserName, LogsPage, today } from '../src/pages/admin/LogsPage'
import { mockApi, renderApp } from './helpers'
import { addDays, dailyCsv, presetRange } from '../src/pages/admin/LogsDaily'
import { allowedAdminPages, permissionInfo } from '../src/auth/access'
import { LIVE_REFRESH_MS } from '../src/api/queries'

const lan = { userId: 2, userName: 'lan', displayName: 'Lan Anh', avatarUrl: null }

const activity = {
  date: '2026-12-15',
  people: [{ ...lan, created: 3, updated: 1, deleted: 1, photos: 2, logins: 1, total: 8, first: '2026-12-15T01:05:00Z', last: '2026-12-15T09:40:12Z' }],
  events: [
    {
      id: 3, at: '2026-12-15T09:40:12Z', actorId: 2, actorName: 'Lan Anh', actorUserName: 'lan', actorAvatarUrl: null,
      action: 'product.deleted', targetType: 'product', targetId: 77, mCode: 'GL-1002', itemCode: 'IC-9', customerName: 'Nike',
      targetDeleted: true, targetUserName: null, details: { mCode: 'GL-1002', itemName: 'Nhãn dệt', productType: 'Woven Label', version: 2 },
    },
    {
      id: 2, at: '2026-12-15T08:15:00Z', actorId: 2, actorName: 'Lan Anh', actorUserName: 'lan', actorAvatarUrl: null,
      action: 'product.updated', targetType: 'product', targetId: 76, mCode: 'GL-1001', itemCode: null, customerName: 'Adidas',
      targetDeleted: false, targetUserName: null,
      details: { changed: ['note', 'soi'], changes: [{ field: 'note', from: 'cũ', to: 'mới' }, { field: 'soi', from: null, to: '75D' }], version: 2 },
    },
    {
      id: 1, at: '2026-12-15T01:05:00Z', actorId: 2, actorName: 'Lan Anh', actorUserName: 'lan', actorAvatarUrl: null,
      action: 'auth.login', targetType: 'user', targetId: 2, mCode: null, itemCode: null, customerName: null,
      targetDeleted: false, targetUserName: 'lan', details: { ip: '172.16.11.20', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36' },
    },
  ],
  total: 3,
  page: 1,
  pageSize: 100,
}

describe('log page', () => {
  beforeEach(() => vi.unstubAllGlobals())

  test('shows what each person did on the day, with old and new values', async () => {
    const calls = mockApi({
      'GET /api/admin/activity': () => activity,
      'GET /api/admin/activity/people': () => [{ id: 2, userName: 'lan', displayName: 'Lan Anh', isActive: true, avatarUrl: null }],
    })
    const user = userEvent.setup()
    renderApp(<LogsPage />, { path: '/admin/logs', route: '/admin/logs' })

    const card = await screen.findByRole('button', { name: /Lan Anh/ })
    expect(within(card).getByText('Thêm').previousSibling).toHaveTextContent('3')
    expect(within(card).getByText('Xoá').previousSibling).toHaveTextContent('1')
    expect(within(card).getByText(/08:05:00 – 16:40:12/)).toBeInTheDocument()

    const [, ...rows] = screen.getAllByRole('row') as [HTMLElement, HTMLElement, HTMLElement, HTMLElement]
    expect(within(rows[0]).getByText('16:40:12')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Xoá mẫu')).toBeInTheDocument()
    expect(within(rows[0]).getByText('GL-1002')).toHaveClass('deleted')
    expect(within(rows[1]).getByRole('link', { name: 'GL-1001' })).toHaveAttribute('href', '/products/76')
    expect(within(rows[1]).getByText('cũ')).toBeInTheDocument()
    expect(within(rows[1]).getByText('mới')).toBeInTheDocument()
    expect(within(rows[1]).getByText('(trống)')).toBeInTheDocument()
    expect(within(rows[2]).getByText(/IP 172\.16\.11\.20 · Chrome/)).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Loại hoạt động'), 'products')
    await user.click(card)
    const last = calls.filter((call) => call.path === '/api/admin/activity').at(-1)!
    expect(last.url.searchParams.get('category')).toBe('products')
    expect(last.url.searchParams.get('userId')).toBe('2')
    expect(last.url.searchParams.get('date')).toBe(today())
  })

  test('the system log lists lines and can show an error', async () => {
    mockApi({
      'GET /api/admin/activity': () => ({ ...activity, people: [], events: [], total: 0 }),
      'GET /api/admin/activity/people': () => [],
      'GET /api/admin/logs': () => ({
        date: today(),
        days: [today()],
        lines: [
          { at: '2026-12-15T03:00:00Z', level: 'Error', message: 'GET /api/x → 500 (12 ms) · lan', exception: 'System.Exception: boom', userName: 'lan', source: 'Serilog.AspNetCore.RequestLoggingMiddleware' },
          { at: '2026-12-15T02:00:00Z', level: 'Information', message: 'Now listening', exception: null, userName: null, source: null },
        ],
        matched: 2,
        truncated: false,
      }),
    })
    const user = userEvent.setup()
    renderApp(<LogsPage />, { path: '/admin/logs', route: '/admin/logs' })

    await user.click(await screen.findByRole('button', { name: 'Nhật ký hệ thống' }))
    expect(await screen.findByText(/GET \/api\/x → 500/)).toBeInTheDocument()
    expect(screen.getByText('Lỗi')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Xem lỗi' }))
    expect(screen.getByText('System.Exception: boom')).toBeInTheDocument()
  })

  test('keeps asking every few seconds, new rows light up, and it can be paused', async () => {
    let events = activity.events.slice(1)
    const calls = mockApi({
      'GET /api/admin/activity': () => ({ ...activity, events, total: events.length }),
      'GET /api/admin/activity/people': () => [],
    })
    const user = userEvent.setup()
    renderApp(<LogsPage />, { path: '/admin/logs', route: '/admin/logs' })

    expect(await screen.findByText('GL-1001')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Trực tiếp')
    events = activity.events
    const deleted = await screen.findByText('GL-1002', {}, { timeout: 5000 })
    expect(deleted.closest('tr')).toHaveClass('log-fresh')

    await user.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    expect(screen.getByRole('status')).toHaveTextContent('Đã tạm dừng')
    const asked = calls.filter((call) => call.path === '/api/admin/activity').length
    await new Promise((resolve) => setTimeout(resolve, LIVE_REFRESH_MS + 500))
    expect(calls.filter((call) => call.path === '/api/admin/activity').length).toBe(asked)
    expect(localStorage.getItem('logs.live.v1')).toBe('false')
    localStorage.removeItem('logs.live.v1')
  }, 15_000)

  test('day by day: each person per day, quiet days, and a jump to that day', async () => {
    const now = today()
    const yesterday = addDays(now, -1)
    const count = (userId: number, created: number, updated: number, deleted: number) => ({ userId, created, updated, deleted, photos: 0, logins: 1, total: created + updated + deleted + 1 })
    const calls = mockApi({
      'GET /api/admin/activity/people': () => [{ id: 2, userName: 'lan', displayName: 'Lan Anh', isActive: true, avatarUrl: null }],
      'GET /api/admin/activity': () => ({ ...activity, date: yesterday }),
      'GET /api/admin/activity/daily': () => ({
        from: addDays(now, -2),
        to: now,
        days: [
          { date: now, people: [count(2, 5, 2, 1)], totals: count(0, 5, 2, 1) },
          { date: yesterday, people: [count(2, 12, 0, 0), count(3, 1, 0, 0)], totals: { ...count(0, 13, 0, 0), logins: 2, total: 15 } },
          { date: addDays(now, -2), people: [], totals: { userId: null, created: 0, updated: 0, deleted: 0, photos: 0, logins: 0, total: 0 } },
        ],
        people: [
          { ...lan, created: 17, updated: 2, deleted: 1, photos: 0, logins: 2, total: 22, first: '2026-12-14T01:00:00Z', last: '2026-12-15T05:00:00Z' },
          { userId: 3, userName: 'hoa', displayName: 'Hoa', avatarUrl: null, created: 1, updated: 0, deleted: 0, photos: 0, logins: 1, total: 2, first: '2026-12-14T01:00:00Z', last: '2026-12-14T01:00:00Z' },
        ],
      }),
    })
    const user = userEvent.setup()
    renderApp(<LogsPage />, { path: '/admin/logs', route: '/admin/logs' })
    await user.click(await screen.findByRole('button', { name: 'Theo ngày' }))

    const first = calls.find((call) => call.path === '/api/admin/activity/daily')!
    expect(first.url.searchParams.get('to')).toBe(now)
    expect(first.url.searchParams.get('from')).toBe(addDays(now, -13))

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    // header, today, Lan; yesterday, Lan, Hoa; quiet day, "nothing done"
    expect(rows).toHaveLength(8)
    expect(rows[1]).toHaveTextContent('Hôm nay')
    expect(within(rows[4]!).getByText('Lan Anh')).toBeInTheDocument()
    expect(within(rows[4]!).getAllByRole('cell')[1]).toHaveTextContent('12')
    expect(rows[7]).toHaveTextContent('Không có hoạt động')

    await user.click(screen.getByRole('checkbox', { name: 'Ẩn ngày không có hoạt động' }))
    expect(within(table).getAllByRole('row')).toHaveLength(6)

    await user.click(screen.getByRole('button', { name: '7 ngày' }))
    expect(calls.filter((call) => call.path === '/api/admin/activity/daily').at(-1)!.url.searchParams.get('from')).toBe(addDays(now, -6))

    await user.click(within(within(table).getAllByRole('row')[4]!).getByRole('button', { name: /Xem chi tiết/ }))
    expect(await screen.findByRole('button', { name: 'Hoạt động người dùng', pressed: true })).toBeInTheDocument()
    const opened = calls.filter((call) => call.path === '/api/admin/activity').at(-1)!
    expect(opened.url.searchParams.get('date')).toBe(yesterday)
    expect(opened.url.searchParams.get('userId')).toBe('2')
  })

  test('ranges and the Excel export', () => {
    expect(presetRange('month', '2026-12-15')).toEqual({ from: '2026-12-01', to: null })
    expect(presetRange('lastMonth', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(presetRange('7', '2026-03-02')).toEqual({ from: '2026-02-24', to: null })
    const csv = dailyCsv(
      {
        from: '2026-12-15', to: '2026-12-15',
        days: [{ date: '2026-12-15', people: [{ userId: 2, created: 3, updated: 1, deleted: 0, photos: 0, logins: 1, total: 5 }], totals: { userId: null, created: 3, updated: 1, deleted: 0, photos: 0, logins: 1, total: 5 } }],
        people: [],
      },
      new Map([[2, { ...lan, created: 3, updated: 1, deleted: 0, photos: 0, logins: 1, total: 5, first: '', last: '' }]]),
    )
    expect(csv.startsWith('\uFEFFNgày,Người thực hiện,Tên đăng nhập,Thêm,Sửa,Xoá,Ảnh,Đăng nhập,Tổng')).toBe(true)
    expect(csv).toContain('2026-12-15,Lan Anh,lan,3,1,0,0,1,5')
  })

  test('the log page is a permission an admin can give', () => {
    expect(permissionInfo().map((entry) => entry.key)).toContain('logs.view')
    expect(permissionInfo().find((entry) => entry.key === 'logs.view')!.label).toBe('Xem nhật ký')
    const pages = allowedAdminPages(false, (permission) => permission === 'logs.view').map((page) => page.to)
    expect(pages).toEqual(['/admin/logs'])
  })

  test('browser names are short', () => {
    expect(browserName('Mozilla/5.0 (iPhone) AppleWebKit Version/17 Mobile Safari/604.1')).toBe('Safari (mobile)')
    expect(browserName('Mozilla/5.0 Chrome/131 Safari/537 Edg/131')).toBe('Edge')
  })
})
