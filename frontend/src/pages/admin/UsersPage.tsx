import { useState, type FormEvent } from 'react'
import { useCreateUser, useResetPassword, useUpdateUser, useUsers, type UserInput } from '../../api/queries'
import type { Permission, Role, UserAccount } from '../../api/types'
import { useAuth } from '../../auth/auth'
import { permissionInfo, staffDefaultPermissions } from '../../auth/access'
import { formatDateTime } from '../../lib/format'

const roleLabels: Record<Role, string> = { admin: 'Admin', staff: 'Nhân viên' }

export function UsersPage() {
  const users = useUsers()
  const [creating, setCreating] = useState(false)

  return (
    <section className="settings">
      <div className="catalog-editor-head">
        <div>
          <h1 className="page-title">Tài khoản</h1>
          <p className="muted small">
            Admin có mọi quyền và là người duy nhất quản lý tài khoản. Nhân viên chỉ vào được các màn hình được tick; đổi quyền
            có hiệu lực ngay, không cần đăng nhập lại. Không có quyền “Xem giá” thì giá hiển thị là 0.
          </p>
        </div>
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          Thêm tài khoản
        </button>
      </div>
      {creating && <CreateUserForm onDone={() => setCreating(false)} />}
      {users.isError && <p className="form-error">{users.error.message}</p>}
      {users.data && (
        <div className="table-scroll">
        <table className="data-table compact permission-table">
          <thead>
            <tr>
              <th>Tài khoản</th>
              <th>Vai trò</th>
              {permissionInfo.map((permission) => (
                <th key={permission.key} className="permission-col" title={`${permission.label}: ${permission.description}`}>
                  {permission.short}
                </th>
              ))}
              <th>Trạng thái</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.data.map((account) => (
              <UserRow key={account.id} account={account} />
            ))}
          </tbody>
        </table>
        </div>
      )}
    </section>
  )
}

function CreateUserForm({ onDone }: { onDone: () => void }) {
  const create = useCreateUser()
  const [input, setInput] = useState<UserInput>({
    userName: '',
    displayName: '',
    role: 'staff',
    password: '',
    permissions: staffDefaultPermissions,
  })
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (input.password.length < 8) return setError('Mật khẩu cần ít nhất 8 ký tự.')
    try {
      await create.mutateAsync({ ...input, userName: input.userName.trim(), displayName: input.displayName.trim() })
      onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không tạo được tài khoản.')
    }
  }

  return (
    <form className="panel inline-form" onSubmit={handleSubmit}>
      <label className="field compact">
        <span>Tên đăng nhập</span>
        <input value={input.userName} onChange={(e) => setInput({ ...input, userName: e.target.value })} required autoComplete="off" />
      </label>
      <label className="field compact">
        <span>Tên hiển thị</span>
        <input value={input.displayName} onChange={(e) => setInput({ ...input, displayName: e.target.value })} required />
      </label>
      <label className="field compact">
        <span>Vai trò</span>
        <select value={input.role} onChange={(e) => setInput({ ...input, role: e.target.value as Role })}>
          <option value="staff">Nhân viên</option>
          <option value="admin">Admin</option>
        </select>
      </label>
      <label className="field compact">
        <span>Mật khẩu ban đầu</span>
        <input type="password" autoComplete="new-password" value={input.password} onChange={(e) => setInput({ ...input, password: e.target.value })} required />
      </label>
      {input.role === 'staff' && (
        <fieldset className="permission-picker wide">
          <legend>Quyền</legend>
          {permissionInfo.map((permission) => (
            <label key={permission.key} className="check">
              <input
                type="checkbox"
                checked={input.permissions.includes(permission.key)}
                onChange={(e) => setInput({ ...input, permissions: toggle(input.permissions, permission.key, e.target.checked) })}
              />
              <span>
                {permission.label}
                <small className="muted"> — {permission.description}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <button type="submit" className="button primary" disabled={create.isPending}>
        Tạo
      </button>
      <button type="button" className="button ghost" onClick={onDone}>
        Hủy
      </button>
      {error && <p className="form-error wide">{error}</p>}
    </form>
  )
}

/** Editing or deleting needs the item open, so those bring "Xem mẫu" along (the server does the same). */
function toggle(list: Permission[], permission: Permission, on: boolean): Permission[] {
  if (on) {
    const needsView = permission === 'products.edit' || permission === 'products.delete'
    return [...new Set([...list, permission, ...(needsView ? (['products.view'] as const) : [])])]
  }
  const dropped: Permission[] = permission === 'products.view' ? ['products.view', 'products.edit', 'products.delete'] : [permission]
  return list.filter((entry) => !dropped.includes(entry))
}

function UserRow({ account }: { account: UserAccount }) {
  const { user } = useAuth()
  const update = useUpdateUser()
  const reset = useResetPassword()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resetting, setResetting] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const isSelf = user?.id === account.id

  async function save(patch: Partial<Pick<UserAccount, 'role' | 'isActive' | 'permissions'>>) {
    setError('')
    setNotice('')
    // Someone turned into staff starts from the usual staff permissions.
    const permissions =
      patch.role === 'staff' && account.role === 'admin' ? staffDefaultPermissions : (patch.permissions ?? account.permissions)
    try {
      await update.mutateAsync({
        id: account.id,
        input: {
          displayName: account.displayName,
          role: account.role,
          isActive: account.isActive,
          ...patch,
          permissions,
        },
      })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không lưu được.')
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (newPassword.length < 8) return setError('Mật khẩu cần ít nhất 8 ký tự.')
    setError('')
    try {
      await reset.mutateAsync({ id: account.id, password: newPassword })
      setResetting(false)
      setNewPassword('')
      setNotice('Đã đặt lại mật khẩu; tài khoản này phải đăng nhập lại.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không đặt lại được.')
    }
  }

  return (
    <tr className={account.isActive ? undefined : 'inactive'}>
      <td>
        <span className="user-cell">
          <strong>{account.displayName}</strong>
          <small className="muted code">{account.userName}</small>
        </span>
      </td>
      <td>
        <select
          aria-label={`Vai trò của ${account.userName}`}
          value={account.role}
          disabled={isSelf || update.isPending}
          onChange={(e) => void save({ role: e.target.value as Role })}
        >
          {Object.entries(roleLabels).map(([role, label]) => (
            <option key={role} value={role}>
              {label}
            </option>
          ))}
        </select>
      </td>
      {permissionInfo.map((permission) => (
        <td key={permission.key} className="permission-col">
          <input
            type="checkbox"
            aria-label={`${permission.label} – ${account.userName}`}
            title={account.role === 'admin' ? 'Admin luôn có mọi quyền' : permission.description}
            checked={account.permissions.includes(permission.key)}
            disabled={account.role === 'admin' || update.isPending}
            onChange={(e) => void save({ permissions: toggle(account.permissions, permission.key, e.target.checked) })}
          />
        </td>
      ))}
      <td>
        <span className={`badge ${account.isActive ? 'accent' : 'neutral'}`} title={`Tạo lúc ${formatDateTime(account.createdAt)}`}>
          {account.isActive ? 'Đang dùng' : 'Đã khóa'}
        </span>
      </td>
      <td className="row-actions">
        {!isSelf && (
          <button type="button" className="button ghost small" onClick={() => void save({ isActive: !account.isActive })}>
            {account.isActive ? 'Khóa' : 'Mở khóa'}
          </button>
        )}
        {resetting ? (
          <form className="row-actions" onSubmit={(event) => void resetPassword(event)}>
            <input
              type="password"
              autoComplete="new-password"
              aria-label={`Mật khẩu mới cho ${account.userName}`}
              placeholder="Mật khẩu mới"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <button type="submit" className="button small" disabled={reset.isPending}>
              Lưu
            </button>
            <button type="button" className="button ghost small" onClick={() => setResetting(false)}>
              Hủy
            </button>
          </form>
        ) : (
          <button type="button" className="button ghost small" onClick={() => setResetting(true)}>
            Đặt lại mật khẩu
          </button>
        )}
        {error && <span className="form-error">{error}</span>}
        {notice && <span className="form-success">{notice}</span>}
      </td>
    </tr>
  )
}
