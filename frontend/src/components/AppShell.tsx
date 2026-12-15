import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { LayoutGrid, LogOut, Plus, ScanSearch, Settings, UserRound } from 'lucide-react'
import { useAuth } from '../auth/auth'
import { allowedAdminPages } from '../auth/access'
import { LanguageSwitcher, t } from '../lib/i18n'
import { Avatar } from './Avatar'

export function Brand() {
  return (
    <NavLink to="/" className="brand">
      <img className="brand-mark" src="/favicon.svg" alt="" aria-hidden="true" />
      {t('app.name')}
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
        <nav className="nav" aria-label={t('nav.main')}>
          {can('products.view') && (
            <NavLink to="/" end>
              <LayoutGrid aria-hidden="true" />
              {t('nav.catalog')}
            </NavLink>
          )}
          {can('products.view') && (
            <NavLink to="/search">
              <ScanSearch aria-hidden="true" />
              {t('nav.search')}
            </NavLink>
          )}
          {can('products.create') && (
            <NavLink to="/products/new">
              <Plus aria-hidden="true" />
              {t('nav.newSample')}
            </NavLink>
          )}
          {manage.length > 0 && (
            <>
              <span className="nav-group-label">{t('nav.admin')}</span>
              {manage.map((page) => (
                <NavLink key={page.to} to={page.to}>
                  <page.icon aria-hidden="true" />
                  {t(page.labelKey)}
                </NavLink>
              ))}
            </>
          )}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
          <Avatar name={user?.displayName} url={user?.avatarUrl} />
          <NavLink to="/account" className="sidebar-user-name">
            <span>{user?.displayName}</span>
            <small>{isAdmin ? t('role.admin') : t('role.staff')}</small>
          </NavLink>
          <button type="button" className="button ghost icon-button" onClick={handleSignOut} aria-label={t('nav.signOut')} title={t('nav.signOut')}>
            <LogOut aria-hidden="true" />
          </button>
        </div>
          <LanguageSwitcher className="sidebar-lang" />
        </div>
      </aside>

      <header className="mobile-bar">
        <Brand />
        <LanguageSwitcher className="mobile-lang" />
        <button type="button" className="button ghost icon-button" onClick={handleSignOut} aria-label={t('nav.signOut')}>
          <LogOut aria-hidden="true" />
        </button>
      </header>

      <main className="content">
        <Outlet />
      </main>

      <nav className="tabbar" aria-label={t('nav.quick')}>
        {can('products.view') && (
          <NavLink to="/" end>
            <LayoutGrid aria-hidden="true" />
            {t('nav.catalog')}
          </NavLink>
        )}
        {can('products.view') && (
          <NavLink to="/search">
            <ScanSearch aria-hidden="true" />
            {t('nav.searchShort')}
          </NavLink>
        )}
        {can('products.create') && (
          <NavLink to="/products/new" className="tab-primary">
            <Plus aria-hidden="true" />
            {t('nav.newSample')}
          </NavLink>
        )}
        {manage[0] && (
          <NavLink to={manage[0].to} className={inManage ? 'active' : undefined}>
            <Settings aria-hidden="true" />
            {t('nav.admin')}
          </NavLink>
        )}
        <NavLink to="/account">
          <UserRound aria-hidden="true" />
          {t('nav.me')}
        </NavLink>
      </nav>
    </div>
  )
}
