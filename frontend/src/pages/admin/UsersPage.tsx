import { useState, type FormEvent } from 'react'
import { useCreateUser, useResetPassword, useUpdateUser, useUsers, type UserInput } from '../../api/queries'
import type { Permission, Role, UserAccount } from '../../api/types'
import { useAuth } from '../../auth/auth'
import { permissionInfo, staffDefaultPermissions } from '../../auth/access'
import { formatDateTime } from '../../lib/format'
import { t } from '../../lib/i18n'
import { Avatar } from '../../components/Avatar'

const roles: Role[] = ['admin', 'staff']
const roleLabel = (role: Role) => (role === 'admin' ? t('role.admin') : t('role.staff'))

export function UsersPage() {
  const users = useUsers()
  const [creating, setCreating] = useState(false)

  return (
    <section className="settings">
      <div className="catalog-editor-head">
        <div>
          <h1 className="page-title">{t('admin.users')}</h1>
          <p className="muted small">
            {t('users.intro')}
          </p>
        </div>
        <button type="button" className="button primary" onClick={() => setCreating(true)}>
          {t('users.add')}
        </button>
      </div>
      {creating && <CreateUserForm onDone={() => setCreating(false)} />}
      {users.isError && <p className="form-error">{users.error.message}</p>}
      {users.data && (
        <div className="table-scroll">
        <table className="data-table compact permission-table">
          <thead>
            <tr>
              <th>{t('users.account')}</th>
              <th>{t('users.role')}</th>
              {permissionInfo().map((permission) => (
                <th key={permission.key} className="permission-col" title={`${permission.label}: ${permission.description}`}>
                  {permission.short}
                </th>
              ))}
              <th>{t('users.status')}</th>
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
    if (input.password.length < 8) return setError(t('users.passwordTooShort'))
    try {
      await create.mutateAsync({ ...input, userName: input.userName.trim(), displayName: input.displayName.trim() })
      onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('users.createFailed'))
    }
  }

  return (
    <form className="panel inline-form" onSubmit={handleSubmit}>
      <label className="field compact">
        <span>{t('login.userName')}</span>
        <input value={input.userName} onChange={(e) => setInput({ ...input, userName: e.target.value })} required autoComplete="off" />
      </label>
      <label className="field compact">
        <span>{t('users.displayName')}</span>
        <input value={input.displayName} onChange={(e) => setInput({ ...input, displayName: e.target.value })} required />
      </label>
      <label className="field compact">
        <span>{t('users.role')}</span>
        <select value={input.role} onChange={(e) => setInput({ ...input, role: e.target.value as Role })}>
          <option value="staff">{t('role.staff')}</option>
          <option value="admin">{t('role.admin')}</option>
        </select>
      </label>
      <label className="field compact">
        <span>{t('users.initialPassword')}</span>
        <input type="password" autoComplete="new-password" value={input.password} onChange={(e) => setInput({ ...input, password: e.target.value })} required />
      </label>
      {input.role === 'staff' && (
        <fieldset className="permission-picker wide">
          <legend>{t('users.permissions')}</legend>
          {permissionInfo().map((permission) => (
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
        {t('users.create')}
      </button>
      <button type="button" className="button ghost" onClick={onDone}>
        {t('form.cancel')}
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
      setError(caught instanceof Error ? caught.message : t('users.saveFailed'))
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (newPassword.length < 8) return setError(t('users.passwordTooShort'))
    setError('')
    try {
      await reset.mutateAsync({ id: account.id, password: newPassword })
      setResetting(false)
      setNewPassword('')
      setNotice(t('users.passwordReset'))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('users.resetFailed'))
    }
  }

  return (
    <tr className={account.isActive ? undefined : 'inactive'}>
      <td>
        <span className="user-cell-row">
          <Avatar name={account.displayName} url={account.avatarUrl} size={32} />
          <span className="user-cell">
            <strong>{account.displayName}</strong>
            <small className="muted code">{account.userName}</small>
          </span>
        </span>
      </td>
      <td>
        <select
          aria-label={t('users.roleOf', { user: account.userName })}
          value={account.role}
          disabled={isSelf || update.isPending}
          onChange={(e) => void save({ role: e.target.value as Role })}
        >
          {roles.map((role) => (
            <option key={role} value={role}>
              {roleLabel(role)}
            </option>
          ))}
        </select>
      </td>
      {permissionInfo().map((permission) => (
        <td key={permission.key} className="permission-col">
          <input
            type="checkbox"
            aria-label={`${permission.label} – ${account.userName}`}
            title={account.role === 'admin' ? t('users.adminHasAll') : permission.description}
            checked={account.permissions.includes(permission.key)}
            disabled={account.role === 'admin' || update.isPending}
            onChange={(e) => void save({ permissions: toggle(account.permissions, permission.key, e.target.checked) })}
          />
        </td>
      ))}
      <td>
        <span className={`badge ${account.isActive ? 'accent' : 'neutral'}`} title={t('users.createdAt', { when: formatDateTime(account.createdAt) })}>
          {account.isActive ? t('users.active') : t('users.locked')}
        </span>
      </td>
      <td className="row-actions">
        {!isSelf && (
          <button type="button" className="button ghost small" onClick={() => void save({ isActive: !account.isActive })}>
            {account.isActive ? t('users.lock') : t('users.unlock')}
          </button>
        )}
        {resetting ? (
          <form className="row-actions" onSubmit={(event) => void resetPassword(event)}>
            <input
              type="password"
              autoComplete="new-password"
              aria-label={t('users.newPasswordFor', { user: account.userName })}
              placeholder={t('account.newPassword')}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <button type="submit" className="button small" disabled={reset.isPending}>
              {t('users.save')}
            </button>
            <button type="button" className="button ghost small" onClick={() => setResetting(false)}>
              {t('form.cancel')}
            </button>
          </form>
        ) : (
          <button type="button" className="button ghost small" onClick={() => setResetting(true)}>
            {t('users.resetPassword')}
          </button>
        )}
        {error && <span className="form-error">{error}</span>}
        {notice && <span className="form-success">{notice}</span>}
      </td>
    </tr>
  )
}
