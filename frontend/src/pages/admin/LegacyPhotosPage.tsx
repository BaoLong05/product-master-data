import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useLegacyJob, useLinkLegacyPhotos, useScanLegacyPhotos } from '../../api/queries'
import type { LegacyPhotoScan } from '../../api/types'
import { t } from '../../lib/i18n'

export function LegacyPhotosPage() {
  const scan = useScanLegacyPhotos()
  const link = useLinkLegacyPhotos()
  const [folder, setFolder] = useState('')
  const [report, setReport] = useState<LegacyPhotoScan | null>(null)
  const [jobToken, setJobToken] = useState<string | null>(null)
  const job = useLegacyJob(jobToken)
  const [error, setError] = useState('')

  async function handleScan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setReport(null)
    setJobToken(null)
    try {
      setReport(await scan.mutateAsync(folder.trim()))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('legacy.scanFailed'))
    }
  }

  async function handleLink() {
    if (!report) return
    setError('')
    try {
      setJobToken((await link.mutateAsync(report.token)).token)
      setReport(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('legacy.linkFailed'))
    }
  }

  return (
    <section className="settings">
      <h1 className="page-title">{t('legacy.title')}</h1>
      <p className="muted">
        {t('legacy.intro')}
      </p>

      <form className="panel inline-form" onSubmit={handleScan}>
        <label className="field compact wide">
          <span>{t('legacy.folder')}</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={t('legacy.folderExample')} required />
        </label>
        <button type="submit" className="button primary" disabled={scan.isPending}>
          {scan.isPending ? t('legacy.scanning') : t('legacy.scan')}
        </button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}

      {report && (
        <div className="panel">
          <h2>{t('legacy.result')}</h2>
          <dl className="stats">
            <div><dt>{t('legacy.files')}</dt><dd className="num">{report.totalFiles.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('legacy.matched')}</dt><dd className="num">{report.matched.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('legacy.alreadyLinked')}</dt><dd className="num">{report.alreadyLinked.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('legacy.ambiguous')}</dt><dd className="num">{report.ambiguous.length.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('legacy.unmatched')}</dt><dd className="num">{report.unmatched.length.toLocaleString('vi-VN')}</dd></div>
          </dl>
          {report.ambiguous.length > 0 && (
            <details>
              <summary>{t('legacy.ambiguousList')}</summary>
              <ul className="plain-list">
                {report.ambiguous.map((item) => (
                  <li key={item.file}>
                    <span className="code">{item.file}</span> →{' '}
                    {item.candidates.map((candidate, index) => (
                      <span key={candidate.productId}>
                        {index > 0 && ', '}
                        <Link to={`/products/${candidate.productId}`}>{candidate.mCode ?? candidate.itemCode ?? candidate.productId}</Link>
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {report.unmatched.length > 0 && (
            <details>
              <summary>{t('legacy.unmatchedList')}</summary>
              <ul className="plain-list code">
                {report.unmatched.map((file) => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="form-actions">
            <button type="button" className="button primary" disabled={report.matched === 0 || link.isPending} onClick={() => void handleLink()}>
              {link.isPending ? t('legacy.linking') : t('legacy.link', { count: report.matched.toLocaleString('vi-VN') })}
            </button>
          </div>
        </div>
      )}

      {job.data && (
        <div className="panel" role="status">
          {job.data.state === 'done' ? (
            <p className="form-success">
              {t('legacy.done', { linked: job.data.linked.toLocaleString('vi-VN'), skipped: job.data.skipped.toLocaleString('vi-VN') })}
            </p>
          ) : job.data.state === 'failed' || job.data.state === 'stopped' ? (
            <p className="form-error">{t('legacy.stopped', { processed: job.data.processed.toLocaleString('vi-VN') })}</p>
          ) : (
            <>
              <p>
                {t('legacy.progress', { processed: job.data.processed.toLocaleString('vi-VN'), total: job.data.total.toLocaleString('vi-VN') })}
              </p>
              <progress max={job.data.total} value={job.data.processed} />
              <p className="muted small">{t('legacy.canLeave')}</p>
            </>
          )}
          {job.data.failed.length > 0 && (
            <details>
              <summary>{t('legacy.failedList', { count: job.data.failed.length })}</summary>
              <ul className="plain-list">
                {job.data.failed.map((item) => (
                  <li key={item.file}>
                    <span className="code">{item.file}</span>: {item.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  )
}
