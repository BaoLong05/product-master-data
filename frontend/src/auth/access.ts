import { FileSpreadsheet, Images, Settings, Users, type LucideIcon } from 'lucide-react'
import type { Permission } from '../api/types'

export type AdminPage = { to: string; label: string; icon: LucideIcon; permission: Permission | 'admin' }

/** Management screens and what opens each one ("admin" = the admin role itself). */
export const adminPages: AdminPage[] = [
  { to: '/admin/settings', label: 'Cấu hình', icon: Settings, permission: 'catalogs.manage' },
  { to: '/admin/users', label: 'Tài khoản', icon: Users, permission: 'admin' },
  { to: '/admin/import', label: 'Nhập Excel', icon: FileSpreadsheet, permission: 'imports.excel' },
  { to: '/admin/legacy-photos', label: 'Ảnh cũ', icon: Images, permission: 'photos.legacy' },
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

/** What each permission opens, in the order the server lists them. */
export const permissionInfo: { key: Permission; short: string; label: string; description: string }[] = [
  { key: 'products.view', short: 'Xem mẫu', label: 'Xem danh mục mẫu', description: 'Danh mục, chi tiết, in ảnh lệnh, lịch sử' },
  { key: 'products.create', short: 'Nhập mẫu', label: 'Nhập mẫu mới', description: 'Màn hình Nhập mẫu, chụp ảnh cho mẫu mình nhập' },
  { key: 'products.edit', short: 'Sửa mẫu', label: 'Sửa mẫu', description: 'Sửa thông tin và chụp lại ảnh mọi mẫu' },
  { key: 'products.delete', short: 'Xóa mẫu', label: 'Xóa mẫu', description: 'Xóa mẫu khỏi danh mục' },
  { key: 'prices.view', short: 'Xem giá', label: 'Xem và nhập giá', description: 'Không có quyền này thì giá hiển thị là 0' },
  { key: 'catalogs.manage', short: 'Cấu hình', label: 'Cấu hình', description: 'Khách hàng, loại sản phẩm, Item Name, loại tiền' },
  { key: 'imports.excel', short: 'Nhập Excel', label: 'Nhập Excel', description: 'Nhập dữ liệu từ file Excel' },
  { key: 'photos.legacy', short: 'Ảnh cũ', label: 'Ảnh cũ', description: 'Đồng bộ ảnh cũ từ thư mục trên máy server' },
]

export const staffDefaultPermissions: Permission[] = ['products.view', 'products.create', 'products.edit']
