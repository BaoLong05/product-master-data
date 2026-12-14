import { useState, type FormEvent } from 'react'
import { useChangeOwnPassword } from '../api/queries'
import { permissionInfo } from '../auth/access'
import { useAuth } from '../auth/auth'

export function AccountPage() {
  const { user } = useAuth()
  const change = useChangeOwnPassword()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    setError('')
    if (newPassword.length < 8) return setError('Mật khẩu mới cần ít nhất 8 ký tự.')
    if (newPassword !== confirm) return setError('Hai lần nhập mật khẩu mới chưa giống nhau.')
    try {
      await change.mutateAsync({ currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirm('')
      setMessage('Đã đổi mật khẩu.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không đổi được mật khẩu.')
    }
  }

  return (
    <section className="narrow-page">
      <h1 className="page-title">Tài khoản của tôi</h1>
      <p className="muted">
        {user?.displayName} · {user?.userName} · {user?.role === 'admin' ? 'Admin' : 'Nhân viên'}
      </p>
      <section className="card">
        <h2 className="card-title">Quyền của bạn</h2>
        {user && user.permissions.length > 0 ? (
          <ul className="permission-list">
            {permissionInfo
              .filter((permission) => user.permissions.includes(permission.key))
              .map((permission) => (
                <li key={permission.key} className="badge accent" title={permission.description}>
                  {permission.label}
                </li>
              ))}
          </ul>
        ) : (
          <p className="muted">Tài khoản chưa được cấp quyền nào. Hãy nhờ admin phân quyền.</p>
        )}
      </section>
      <form className="panel stack" onSubmit={handleSubmit}>
        <h2>Đổi mật khẩu</h2>
        <label className="field">
          <span>Mật khẩu hiện tại</span>
          <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>Mật khẩu mới</span>
          <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>Nhập lại mật khẩu mới</span>
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={change.isPending}>
            Đổi mật khẩu
          </button>
        </div>
      </form>
    </section>
  )
}
