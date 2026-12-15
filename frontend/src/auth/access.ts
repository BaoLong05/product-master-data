import { FileSpreadsheet, Images, ScrollText, Settings, Users, type LucideIcon } from 'lucide-react'
import type { Permission } from '../api/types'
import { t } from '../lib/i18n'

/** labelKey: interface text key (lib/i18n). */
export type AdminPage = { to: string; labelKey: string; icon: LucideIcon; permission: Permission | 'admin' }

/** Management screens and what opens each one ("admin" = the admin role itself). */
export const adminPages: AdminPage[] = [
  { to: '/admin/settings', labelKey: 'admin.settings', icon: Settings, permission: 'catalogs.manage' },
  { to: '/admin/users', labelKey: 'admin.users', icon: Users, permission: 'admin' },
  { to: '/admin/import', labelKey: 'admin.import', icon: FileSpreadsheet, permission: 'imports.excel' },
  { to: '/admin/legacy-photos', labelKey: 'admin.legacyPhotos', icon: Images, permission: 'photos.legacy' },
  { to: '/admin/logs', labelKey: 'admin.logs', icon: ScrollText, permission: 'logs.view' },
]

export function allowedAdminPages(isAdmin: boolean, can: (permission: Permission) => boolean): AdminPage[] {
  return adminPages.filter((page) => (page.permission === 'admin' ? isAdmin : can(page.permission)))
}

/** Where someone lands after signing in: the first screen they may open. */
export function homePath(isAdmin: boolean, can: (permission: Permission) => boolean): string {
  if (can('products.view')) return '/'
  if (can('products.create')) return '/products/new'
  return allowedAdminPages(isAdmin, can)[0]?.to ?? '/account'
}

/** What each permission opens, in the order the server lists them (text in the current language). */
const permissionKeys: Permission[] = [
  'products.view',
  'products.create',
  'products.edit',
  'products.delete',
  'prices.view',
  'catalogs.manage',
  'imports.excel',
  'photos.legacy',
  'logs.view',
]

export function permissionInfo(): { key: Permission; short: string; label: string; description: string }[] {
  return permissionKeys.map((key) => ({
    key,
    short: t(`perm.${key}.short`),
    label: t(`perm.${key}.label`),
    description: t(`perm.${key}.desc`),
  }))
}

export const staffDefaultPermissions: Permission[] = ['products.view', 'products.create', 'products.edit']
