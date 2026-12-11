import { useState } from 'react'
import { useCommitImport, useImports, usePreviewImport } from '../../api/queries'
import type { ImportPreview, ImportResult } from '../../api/types'
import { formatDateTime } from '../../lib/format'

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
      setError(caught instanceof Error ? caught.message : 'Không đọc được file.')
    }
  }

  async function handleCommit() {
    if (!report) return
    setError('')
    try {
      setResult(await commit.mutateAsync(report.token))
      setReport(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không nhập được.')
    }
  }

  return (
    <section className="settings">
      <h1 className="page-title">Nhập dữ liệu từ Excel</h1>
      <p className="muted">
        Đọc sheet <strong>DATA</strong> theo tên cột của sheet cũ. Mọi dòng có dữ liệu đều được nhập, kể cả dòng trùng M.CODE
        (gắn nhãn "cần kiểm tra"). Dòng chỉ có giá trị mặc định (KH Duyệt, Khu vực…) được bỏ qua. Công thức không được chạy;
        giá trị không hợp lệ được giữ nguyên trong dữ liệu gốc của dòng.
      </p>

      <div className="panel">
        <label className="field">
          <span>File .xlsx</span>
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={preview.isPending || commit.isPending}
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
        </label>
        {preview.isPending && <p role="status">Đang đọc file… (file lớn có thể mất vài chục giây)</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>

      {report && (
        <div className="panel">
          <h2>Kết quả xem trước: {report.fileName}</h2>
          {report.alreadyImported ? (
            <p className="form-error">File này đã được nhập trước đó; không thể nhập lại.</p>
          ) : null}
          <dl className="stats">
            <div><dt>Số dòng</dt><dd className="num">{report.totalRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Dòng trống bỏ qua</dt><dd className="num">{report.skippedPlaceholderRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Dòng trùng M.CODE</dt><dd className="num">{report.duplicateMCodeRows.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Khách hàng mới</dt><dd className="num">{report.newCustomers.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Ô không hợp lệ</dt><dd className="num">{report.invalidValueCount.toLocaleString('vi-VN')}</dd></div>
          </dl>
          {report.issues.length > 0 && (
            <details>
              <summary>Các ô không hợp lệ (giữ nguyên giá trị gốc)</summary>
              <table className="data-table compact">
                <thead>
                  <tr><th>Dòng</th><th>Cột</th><th>Giá trị</th><th>Lý do</th></tr>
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
              {commit.isPending ? 'Đang nhập…' : `Nhập ${report.totalRows.toLocaleString('vi-VN')} dòng`}
            </button>
            <button type="button" className="button ghost" onClick={() => setReport(null)}>
              Hủy
            </button>
          </div>
        </div>
      )}

      {result && (
        <p className="form-success" role="status">
          Đã nhập {result.rowsInserted.toLocaleString('vi-VN')} dòng ({result.duplicateMCodes.toLocaleString('vi-VN')} dòng
          trùng M.CODE cần kiểm tra).
        </p>
      )}

      <h2>Lịch sử nhập</h2>
      {history.data && history.data.length === 0 && <p className="muted">Chưa nhập file nào.</p>}
      {history.data && history.data.length > 0 && (
        <table className="data-table compact">
          <thead>
            <tr><th>Thời điểm</th><th>File</th><th>Người nhập</th><th>Số dòng</th><th>Trùng M.CODE</th><th>Ô không hợp lệ</th></tr>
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
