import { Navigate, Route, Routes, useLocation } from 'react-router'
import type { ReactNode } from 'react'
import { useAuth } from './auth/auth'
import { homePath } from './auth/access'
import { ImageViewerProvider } from './components/ImageViewer'
import type { Permission } from './api/types'
import { AppShell } from './components/AppShell'
import { LoginPage } from './pages/LoginPage'
import { CatalogPage } from './pages/CatalogPage'
import { SearchPage } from './pages/SearchPage'
import { ProductDetailPage } from './pages/ProductDetailPage'
import { ProductFormPage } from './pages/ProductFormPage'
import { LabelPrintPage } from './pages/LabelPrintPage'
import { CompanyMovePage } from './pages/CompanyMovePage'
import { PrintOrderPage } from './pages/PrintOrderPage'
import { AccountPage } from './pages/AccountPage'
import { SettingsPage } from './pages/admin/SettingsPage'
import { UsersPage } from './pages/admin/UsersPage'
import { LogsPage } from './pages/admin/LogsPage'
import { ImportPage } from './pages/admin/ImportPage'
import { LegacyPhotosPage } from './pages/admin/LegacyPhotosPage'
import { PhoneCapturePage } from './pages/PhoneCapturePage'
import { t } from './lib/i18n'

export function App() {
  const { user, loading, isAdmin, can } = useAuth()
  const { pathname } = useLocation()

  // The phone that scanned the QR code needs no sign-in.
  if (pathname.startsWith('/phone/')) {
    return (
      <Routes>
        <Route path="/phone/:token" element={<PhoneCapturePage />} />
      </Routes>
    )
  }

  if (loading) return <p className="page-status" role="status">{t('app.loading')}</p>
  if (!user) return <LoginPage />

  const home = homePath(isAdmin, can)
  /** A screen the person may not open sends them to their own start page. */
  const guard = (allowed: boolean, element: ReactNode) => (allowed ? element : <Navigate to={home} replace />)
  const need = (permission: Permission, element: ReactNode) => guard(can(permission), element)

  return (
    <ImageViewerProvider>
    <Routes>
      <Route path="/products/:id/print" element={need('products.view', <PrintOrderPage />)} />
      <Route path="/print/labels" element={need('products.view', <LabelPrintPage />)} />
      <Route element={<AppShell />}>
        <Route index element={need('products.view', <CatalogPage />)} />
        <Route path="/search" element={need('products.view', <SearchPage />)} />
        <Route path="/products/new" element={need('products.create', <ProductFormPage />)} />
        <Route path="/products/:id" element={need('products.view', <ProductDetailPage />)} />
        <Route path="/products/:id/edit" element={need('products.edit', <ProductFormPage />)} />
        <Route path="/companies/move" element={need('products.edit', <CompanyMovePage />)} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/admin/settings" element={need('catalogs.manage', <SettingsPage />)} />
        <Route path="/admin/users" element={guard(isAdmin, <UsersPage />)} />
        <Route path="/admin/import" element={need('imports.excel', <ImportPage />)} />
        <Route path="/admin/legacy-photos" element={need('photos.legacy', <LegacyPhotosPage />)} />
        <Route path="/admin/logs" element={need('logs.view', <LogsPage />)} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
    </ImageViewerProvider>
  )
}
