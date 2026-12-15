import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/auth'
import { LanguageSwitcher, t } from '../lib/i18n'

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
      setError(caught instanceof ApiError ? caught.message : t('login.noServer'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={handleSubmit}>
        <LanguageSwitcher className="login-lang" />
        <div className="login-brand">
          <img src="/logo.svg" alt="Glory V.T Vietnam" />
          <span>{t('app.name')}</span>
        </div>
        <div>
          <h1 className="page-title">{t('login.title')}</h1>
          <p className="page-subtitle">{t('login.subtitle')}</p>
        </div>
        <label className="field">
          <span>{t('login.userName')}</span>
          <input autoComplete="username" value={userName} onChange={(e) => setUserName(e.target.value)} required />
        </label>
        <label className="field">
          <span>{t('login.password')}</span>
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
          {busy ? t('login.busy') : t('login.title')}
        </button>
      </form>
    </main>
  )
}
