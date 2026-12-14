import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useLegacyJob, useLinkLegacyPhotos, useScanLegacyPhotos } from '../../api/queries'
import type { LegacyPhotoScan } from '../../api/types'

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
      setError(caught instanceof Error ? caught.message : 'Không quét được thư mục.')
    }
  }

  async function handleLink() {
    if (!report) return
    setError('')
    try {
      setJobToken((await link.mutateAsync(report.token)).token)
      setReport(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không gắn được ảnh.')
    }
  }

  return (
    <section className="settings">
      <h1 className="page-title">Đồng bộ ảnh cũ từ Google Drive</h1>
      <p className="muted">
        Tải toàn bộ ảnh từ Drive về một thư mục trên máy server (bên trong thư mục được cấu hình <code>Photos:ImportRoot</code>),
        rồi quét. Ảnh được ghép theo tên file với cột "Lệnh Sample/SX" (vd <code>AS-WL-095_MPD_1.jpg</code>), nếu không khớp thì
        theo Item Code. Ảnh khớp nhiều item sẽ không tự gắn.
      </p>

      <form className="panel inline-form" onSubmit={handleScan}>
        <label className="field compact wide">
          <span>Thư mục trên máy server</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="vd D:\DriveExport\PIC" required />
        </label>
        <button type="submit" className="button primary" disabled={scan.isPending}>
          {scan.isPending ? 'Đang quét…' : 'Quét thử'}
        </button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}

      {report && (
        <div className="panel">
          <h2>Kết quả quét</h2>
          <dl className="stats">
            <div><dt>Ảnh trong thư mục</dt><dd className="num">{report.totalFiles.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Khớp 1 item</dt><dd className="num">{report.matched.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Đã gắn trước đó</dt><dd className="num">{report.alreadyLinked.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Khớp nhiều item</dt><dd className="num">{report.ambiguous.length.toLocaleString('vi-VN')}</dd></div>
            <div><dt>Không khớp</dt><dd className="num">{report.unmatched.length.toLocaleString('vi-VN')}</dd></div>
          </dl>
          {report.ambiguous.length > 0 && (
            <details>
              <summary>Ảnh khớp nhiều item (cần gắn tay)</summary>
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
              <summary>Ảnh không khớp item nào</summary>
              <ul className="plain-list code">
                {report.unmatched.map((file) => (
                  <li key={file}>{file}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="form-actions">
            <button type="button" className="button primary" disabled={report.matched === 0 || link.isPending} onClick={() => void handleLink()}>
              {link.isPending ? 'Đang gắn ảnh…' : `Gắn ${report.matched.toLocaleString('vi-VN')} ảnh`}
            </button>
          </div>
        </div>
      )}

      {job.data && (
        <div className="panel" role="status">
          {job.data.state === 'done' ? (
            <p className="form-success">
              Xong: đã gắn {job.data.linked.toLocaleString('vi-VN')} ảnh; bỏ qua {job.data.skipped.toLocaleString('vi-VN')} ảnh đã có.
            </p>
          ) : job.data.state === 'failed' || job.data.state === 'stopped' ? (
            <p className="form-error">Dừng giữa chừng sau {job.data.processed.toLocaleString('vi-VN')} ảnh. Ảnh đã gắn vẫn được giữ; quét lại để tiếp tục.</p>
          ) : (
            <>
              <p>
                Đang gắn ảnh… {job.data.processed.toLocaleString('vi-VN')} / {job.data.total.toLocaleString('vi-VN')}
              </p>
              <progress max={job.data.total} value={job.data.processed} />
              <p className="muted small">Có thể rời trang; việc gắn ảnh vẫn chạy trên máy server.</p>
            </>
          )}
          {job.data.failed.length > 0 && (
            <details>
              <summary>Ảnh lỗi ({job.data.failed.length})</summary>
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
