import { useRef, useState, type FormEvent } from 'react'
import { Camera, Trash2 } from 'lucide-react'
import { useChangeOwnPassword, useProfilePicture, useUpdateProfile } from '../api/queries'
import { Avatar } from '../components/Avatar'
import { prepareImage } from '../lib/image'
import { permissionInfo } from '../auth/access'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/auth'
import { LanguageSwitcher, t } from '../lib/i18n'

/** Name, contact details and profile picture of the signed-in person. */
function ProfileCard() {
  const { user } = useAuth()
  const update = useUpdateProfile()
  const { upload, remove } = useProfilePicture()
  const fileInput = useRef<HTMLInputElement>(null)
  const [displayName, setDisplayName] = useState(user?.displayName ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [pictureError, setPictureError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage('')
    setError('')
    setFieldErrors({})
    if (!displayName.trim()) return setFieldErrors({ displayName: [t('profile.nameRequired')] })
    try {
      await update.mutateAsync({ displayName: displayName.trim(), email: email.trim(), phone: phone.trim() })
      setMessage(t('profile.saved'))
    } catch (caught) {
      if (caught instanceof ApiError) setFieldErrors(caught.fieldErrors)
      setError(caught instanceof Error ? caught.message : t('users.saveFailed'))
    }
  }

  async function choosePicture(file: File | undefined) {
    if (!file) return
    setPictureError('')
    try {
      await upload.mutateAsync(await prepareImage(file, 1024))
    } catch (caught) {
      setPictureError(caught instanceof Error ? caught.message : t('detail.uploadFailed'))
    }
  }

  const busyPicture = upload.isPending || remove.isPending
  return (
    <section className="card profile-card">
      <h2 className="card-title">{t('profile.title')}</h2>
      <div className="profile-picture">
        <Avatar name={user?.displayName} url={user?.avatarUrl} size={96} />
        <div className="stack-tight">
          <div className="form-actions">
            <button type="button" className="button" onClick={() => fileInput.current?.click()} disabled={busyPicture}>
              <Camera aria-hidden="true" />
              {user?.avatarUrl ? t('profile.changePicture') : t('profile.addPicture')}
            </button>
            {user?.avatarUrl && (
              <button type="button" className="button ghost" onClick={() => void remove.mutateAsync()} disabled={busyPicture}>
                <Trash2 aria-hidden="true" />
                {t('profile.removePicture')}
              </button>
            )}
          </div>
          <span className="muted small">{upload.isPending ? t('photo.uploading') : t('profile.pictureHint')}</span>
          {pictureError && <span className="form-error">{pictureError}</span>}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          data-testid="avatar-file"
          onChange={(event) => {
            void choosePicture(event.target.files?.[0])
            event.target.value = ''
          }}
        />
      </div>
      <form className="profile-form" onSubmit={save} noValidate>
        <label className="field">
          <span>{t('users.displayName')}</span>
          <input value={displayName} maxLength={100} onChange={(e) => setDisplayName(e.target.value)} required autoComplete="name" />
          {fieldErrors.displayName && <span className="field-error">{fieldErrors.displayName[0]}</span>}
        </label>
        <label className="field">
          <span>{t('login.userName')}</span>
          <input value={user?.userName ?? ''} readOnly className="code readonly" />
          <span className="field-hint">{t('profile.userNameHint')}</span>
        </label>
        <label className="field">
          <span>{t('profile.email')}</span>
          <input type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="ten@congty.vn" />
          {fieldErrors.email && <span className="field-error">{fieldErrors.email[0]}</span>}
        </label>
        <label className="field">
          <span>{t('profile.phone')}</span>
          <input type="tel" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
          {fieldErrors.phone && <span className="field-error">{fieldErrors.phone[0]}</span>}
        </label>
        {error && <p className="form-error wide" role="alert">{error}</p>}
        {message && <p className="form-success wide" role="status">{message}</p>}
        <div className="form-actions wide">
          <button type="submit" className="button primary" disabled={update.isPending}>
            {update.isPending ? t('form.saving') : t('profile.save')}
          </button>
        </div>
      </form>
    </section>
  )
}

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
    if (newPassword.length < 8) return setError(t('account.tooShort'))
    if (newPassword !== confirm) return setError(t('account.mismatch'))
    try {
      await change.mutateAsync({ currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirm('')
      setMessage(t('account.changed'))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('account.changeFailed'))
    }
  }

  return (
    <section className="account-page">
      <div>
        <h1 className="page-title">{t('account.title')}</h1>
        <p className="muted">
          {user?.displayName} · {user?.userName} · {user?.role === 'admin' ? t('role.admin') : t('role.staff')}
        </p>
      </div>
      <div className="account-layout">
      {user && <ProfileCard key={user.id} />}
      <div className="account-side">
      <section className="card">
        <h2 className="card-title">{t('account.permissions')}</h2>
        {user && user.permissions.length > 0 ? (
          <ul className="permission-list">
            {permissionInfo()
              .filter((permission) => user.permissions.includes(permission.key))
              .map((permission) => (
                <li key={permission.key} className="badge accent" title={permission.description}>
                  {permission.label}
                </li>
              ))}
          </ul>
        ) : (
          <p className="muted">{t('account.noPermissions')}</p>
        )}
      </section>
      <section className="card">
        <h2 className="card-title">{t('account.language')}</h2>
        <LanguageSwitcher />
      </section>
      <form className="panel stack" onSubmit={handleSubmit}>
        <h2 className="card-title">{t('account.changePassword')}</h2>
        <label className="field">
          <span>{t('account.currentPassword')}</span>
          <input type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>{t('account.newPassword')}</span>
          <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>{t('account.confirmPassword')}</span>
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {message && <p className="form-success" role="status">{message}</p>}
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={change.isPending}>
            {t('account.changePassword')}
          </button>
        </div>
      </form>
      </div>
      </div>
    </section>
  )
}
