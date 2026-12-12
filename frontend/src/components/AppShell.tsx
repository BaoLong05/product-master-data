import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { LayoutGrid, LogOut, Plus, ScanSearch, Settings, UserRound } from 'lucide-react'
import { useAuth } from '../auth/auth'
import { allowedAdminPages } from '../auth/access'

function initials(name: string | undefined): string {
  if (!name) return '?'
  const words = name.trim().split(/\s+/)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words.at(-1)?.[0] ?? '') : '')).toUpperCase()
}

export function Brand() {
  return (
    <NavLink to="/" className="brand">
      <img className="brand-mark" src="/favicon.svg" alt="" aria-hidden="true" />
      Thư viện mẫu
    </NavLink>
  )
}

export function AppShell() {
  const { user, isAdmin, can, signOut } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const manage = allowedAdminPages(isAdmin, can)
  const inManage = manage.some((page) => pathname.startsWith(page.to))

  async function handleSignOut() {
    await signOut()
    navigate('/', { replace: true })
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand />
        <nav className="nav" aria-label="Chính">
          {can('products.view') && (
            <NavLink to="/" end>
              <LayoutGrid aria-hidden="true" />
              Danh mục
            </NavLink>
          )}
          {can('products.view') && (
            <NavLink to="/search">
              <ScanSearch aria-hidden="true" />
              Tìm kiếm
            </NavLink>
          )}
          {can('products.create') && (
            <NavLink to="/products/new">
              <Plus aria-hidden="true" />
              Nhập mẫu
            </NavLink>
          )}
          {manage.length > 0 && (
            <>
              <span className="nav-group-label">Quản trị</span>
              {manage.map((page) => (
                <NavLink key={page.to} to={page.to}>
                  <page.icon aria-hidden="true" />
                  {page.label}
                </NavLink>
              ))}
            </>
          )}
        </nav>
        <div className="sidebar-user">
          <span className="avatar" aria-hidden="true">
            {initials(user?.displayName)}
          </span>
          <NavLink to="/account" className="sidebar-user-name">
            <span>{user?.displayName}</span>
            <small>{isAdmin ? 'Admin' : 'Nhân viên'}</small>
          </NavLink>
          <button type="button" className="button ghost icon-button" onClick={handleSignOut} aria-label="Đăng xuất" title="Đăng xuất">
            <LogOut aria-hidden="true" />
          </button>
        </div>
      </aside>

      <header className="mobile-bar">
        <Brand />
        <button type="button" className="button ghost icon-button" onClick={handleSignOut} aria-label="Đăng xuất">
          <LogOut aria-hidden="true" />
        </button>
      </header>

      <main className="content">
        <Outlet />
      </main>

      <nav className="tabbar" aria-label="Điều hướng nhanh">
        {can('products.view') && (
          <NavLink to="/" end>
            <LayoutGrid aria-hidden="true" />
            Danh mục
          </NavLink>
        )}
        {can('products.view') && (
          <NavLink to="/search">
            <ScanSearch aria-hidden="true" />
            Tìm
          </NavLink>
        )}
        {can('products.create') && (
          <NavLink to="/products/new" className="tab-primary">
            <Plus aria-hidden="true" />
            Nhập mẫu
          </NavLink>
        )}
        {manage[0] && (
          <NavLink to={manage[0].to} className={inManage ? 'active' : undefined}>
            <Settings aria-hidden="true" />
            Quản trị
          </NavLink>
        )}
        <NavLink to="/account">
          <UserRound aria-hidden="true" />
          Tôi
        </NavLink>
      </nav>
    </div>
  )
}
