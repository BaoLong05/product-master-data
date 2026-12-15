import { useState } from 'react'
import { useCommitImport, useImports, usePreviewImport } from '../../api/queries'
import type { ImportPreview, ImportResult } from '../../api/types'
import { formatDateTime } from '../../lib/format'
import { t } from '../../lib/i18n'

export function ImportPage() {
  const preview = usePreviewImport()
  const commit = useCommitImport()
  const history = useImports()
  const [report, setReport] = useState<ImportPreview | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')

  async function handleFile(file: File | undefined) {
    if (!file) return
    setError('')
    setReport(null)
    setResult(null)
    try {
      setReport(await preview.mutateAsync(file))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('import.readFailed'))
    }
  }

  async function handleCommit() {
    if (!report) return
    setError('')
    try {
      setResult(await commit.mutateAsync(report.token))
      setReport(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('import.failed'))
    }
  }

  return (
    <section className="settings">
      <h1 className="page-title">{t('import.title')}</h1>
      <p className="muted">
        {t('import.intro')}
      </p>

      <div className="panel">
        <label className="field">
          <span>{t('import.file')}</span>
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={preview.isPending || commit.isPending}
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
        </label>
        {preview.isPending && <p role="status">{t('import.reading')}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>

      {report && (
        <div className="panel">
          <h2>{t('import.previewOf', { file: report.fileName })}</h2>
          {report.alreadyImported ? (
            <p className="form-error">{t('import.alreadyImported')}</p>
          ) : null}
          <dl className="stats">
            <div><dt>{t('import.rows')}</dt><dd className="num">{report.totalRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('import.skipped')}</dt><dd className="num">{report.skippedPlaceholderRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('import.duplicateRows')}</dt><dd className="num">{report.duplicateMCodeRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('import.newCustomers')}</dt><dd className="num">{report.newCustomers.toLocaleString('vi-VN')}</dd></div>
            <div><dt>{t('import.invalidCells')}</dt><dd className="num">{report.invalidValueCount.toLocaleString('vi-VN')}</dd></div>
          </dl>
          {report.issues.length > 0 && (
            <details>
              <summary>{t('import.invalidList')}</summary>
              <table className="data-table compact">
                <thead>
                  <tr><th>{t('import.row')}</th><th>{t('import.column')}</th><th>{t('import.value')}</th><th>{t('import.reason')}</th></tr>
                </thead>
                <tbody>
                  {report.issues.map((issue, index) => (
                    <tr key={index}>
                      <td className="num">{issue.row}</td>
                      <td>{issue.column}</td>
                      <td className="code">{issue.value}</td>
                      <td>{issue.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="button primary"
              disabled={report.alreadyImported || commit.isPending}
              onClick={() => void handleCommit()}
            >
              {commit.isPending ? t('import.importing') : t('import.importRows', { rows: report.totalRows.toLocaleString('vi-VN') })}
            </button>
            <button type="button" className="button ghost" onClick={() => setReport(null)}>
              {t('form.cancel')}
            </button>
          </div>
        </div>
      )}

      {result && (
        <p className="form-success" role="status">
          {t('import.done', { rows: result.rowsInserted.toLocaleString('vi-VN'), duplicates: result.duplicateMCodes.toLocaleString('vi-VN') })}
        </p>
      )}

      <h2>{t('import.history')}</h2>
      {history.data && history.data.length === 0 && <p className="muted">{t('import.noHistory')}</p>}
      {history.data && history.data.length > 0 && (
        <table className="data-table compact">
          <thead>
            <tr><th>{t('import.when')}</th><th>{t('import.fileName')}</th><th>{t('import.by')}</th><th>{t('import.rows')}</th><th>{t('import.duplicates')}</th><th>{t('import.invalidCells')}</th></tr>
          </thead>
          <tbody>
            {history.data.map((item) => (
              <tr key={item.importId}>
                <td className="num">{formatDateTime(item.createdAt)}</td>
                <td>{item.fileName}</td>
                <td>{item.createdByName}</td>
                <td className="num">{item.rowsInserted.toLocaleString('vi-VN')}</td>
                <td className="num">{item.duplicateMCodes.toLocaleString('vi-VN')}</td>
                <td className="num">{item.invalidValues.toLocaleString('vi-VN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
