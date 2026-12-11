import { useState, type FormEvent } from 'react'
import { Tag } from 'lucide-react'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/auth'

export function LoginPage() {
  const { signIn } = useAuth()
  const [userName, setUserName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await signIn(userName.trim(), password)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Không kết nối được máy chủ.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Tag />
          </span>
          Thư viện mẫu
        </div>
        <div>
          <h1 className="page-title">Đăng nhập</h1>
          <p className="page-subtitle">Tra cứu, nhập mẫu và chụp ảnh lệnh.</p>
        </div>
        <label className="field">
          <span>Tên đăng nhập</span>
          <input autoComplete="username" value={userName} onChange={(e) => setUserName(e.target.value)} required />
        </label>
        <label className="field">
          <span>Mật khẩu</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button primary block" disabled={busy}>
          {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </main>
  )
}
