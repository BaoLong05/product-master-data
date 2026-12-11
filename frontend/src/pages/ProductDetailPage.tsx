import { useState } from 'react'
import { ExternalLink, History, Info, Pencil, Printer, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { useCatalogs, useDeleteProduct, useProduct, useProductHistory, useUploadPhoto } from '../api/queries'
import type { HistoryEntry, Product } from '../api/types'
import { useAuth } from '../auth/auth'
import { PhotoSlot } from '../components/PhotoSlot'
import { ProductCell } from '../components/ProductCell'
import { productColumns } from '../fields'
import { formatDateTime } from '../lib/format'
import { driveImageUrl, driveViewUrl } from '../lib/drive'
import { prepareImage } from '../lib/image'

const actionLabels: Record<string, string> = {
  'product.created': 'Tạo item',
  'product.updated': 'Sửa item',
  'product.deleted': 'Xóa item',
  'product.imported': 'Nhập từ Excel',
  'photo.uploaded': 'Tải ảnh',
  'photo.linked': 'Gắn ảnh cũ',
}

export function ProductDetailPage() {
  const productId = Number(useParams().id)
  const product = useProduct(productId)

  if (product.isPending) return <p className="page-status" role="status">Đang tải…</p>
  if (product.isError) {
    return (
      <div className="empty">
        <p className="form-error">{product.error.message}</p>
        <Link to="/" className="button">
          Về danh mục
        </Link>
      </div>
    )
  }
  return <ProductDetail product={product.data} />
}

function ProductDetail({ product }: { product: Product }) {
  const { can } = useAuth()
  const navigate = useNavigate()
  const catalogs = useCatalogs()
  const upload = useUploadPhoto(product.id)
  const remove = useDeleteProduct()
  const [uploadingKind, setUploadingKind] = useState<'order' | 'sample' | null>(null)
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({})
  const [historyOpen, setHistoryOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const history = useProductHistory(product.id, historyOpen)

  async function handlePhoto(kind: 'order' | 'sample', file: File) {
    setUploadingKind(kind)
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    try {
      await upload.mutateAsync({ kind, file: await prepareImage(file) })
    } catch (error) {
      setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? error.message : 'Lỗi tải ảnh.' }))
    } finally {
      setUploadingKind(null)
    }
  }

  async function handleDelete() {
    setDeleteError('')
    try {
      await remove.mutateAsync({ id: product.id, version: product.version })
      navigate('/', { replace: true })
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Không xóa được.')
    }
  }

  const fields = productColumns.filter((column) => column.kind !== 'photo')
  const filled = fields.filter((column) => hasValue(product, column.key))
  const empty = fields.filter((column) => !hasValue(product, column.key))

  return (
    <article className="detail">
      <header className="detail-head">
        <div>
          <p className="muted">{product.customerName ?? 'Chưa có khách hàng'}</p>
          <h1 className="page-title code">{product.mCode ?? 'Chưa có M.CODE'}</h1>
          <div className="tile-meta">
            {product.itemCode && <span className="badge neutral">{product.itemCode}</span>}
            {product.productType && <span className="badge accent">{product.productType}</span>}
            {product.mCodeLegacyDuplicate && <span className="badge warn">M.CODE trùng trong dữ liệu cũ — đổi sang mã duy nhất khi sửa</span>}
          </div>
        </div>
        <div className="toolbar-actions">
          {can('products.edit') && (
            <Link to={`/products/${product.id}/edit`} className="button primary">
              <Pencil aria-hidden="true" />
              Sửa
            </Link>
          )}
          <Link
            to={`/products/${product.id}/print`}
            className={`button${product.photos.order ? '' : ' disabled'}`}
            aria-disabled={!product.photos.order}
            onClick={(event) => {
              if (!product.photos.order) event.preventDefault()
            }}
          >
            <Printer aria-hidden="true" />
            In ảnh lệnh
          </Link>
          {can('products.delete') && (
            <button type="button" className="button danger-ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" />
              Xóa
            </button>
          )}
        </div>
      </header>

      {confirmDelete && (
        <div className="panel confirm" role="alertdialog" aria-labelledby="confirm-delete-title">
          <p id="confirm-delete-title">
            Xóa item <strong className="code">{product.mCode ?? product.id}</strong>? Item sẽ ẩn khỏi danh mục; lịch sử và
            ảnh vẫn được giữ.
          </p>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <div className="form-actions">
            <button type="button" className="button danger" onClick={handleDelete} disabled={remove.isPending}>
              Xóa item
            </button>
            <button type="button" className="button ghost" onClick={() => setConfirmDelete(false)}>
              Giữ lại
            </button>
          </div>
        </div>
      )}

      <div className="detail-layout">
      <div>
      {product.photos.legacy.length === 0 && driveImageUrl(product.legacyPicUrl, 1200) && (
        <section className="card" style={{ marginBottom: 'var(--space-4)' }}>
          <h2 className="card-title">Ảnh cũ trên Google Drive (tạm thời)</h2>
          <p className="muted small">Ảnh được tải trực tiếp từ Google Drive cho tới khi ảnh cũ được chép về máy server.</p>
          <a href={driveViewUrl(product.legacyPicUrl) ?? undefined} target="_blank" rel="noreferrer noopener" className="drive-photo">
            <img
              src={driveImageUrl(product.legacyPicUrl, 1200)!}
              alt="Ảnh cũ trên Google Drive"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={(event) => {
                event.currentTarget.hidden = true
              }}
            />
            <span className="button small">
              <ExternalLink aria-hidden="true" />
              Mở trên Google Drive
            </span>
          </a>
        </section>
      )}

      <div className="photo-pair">
        <PhotoSlot
          label="Ảnh lệnh"
          hint="Chụp rõ cả tờ lệnh"
          photo={product.photos.order}
          pending={null}
          busy={uploadingKind === 'order'}
          error={photoErrors.order}
          onSelect={can('products.edit') ? (file) => void handlePhoto('order', file) : undefined}
        />
        <PhotoSlot
          label="Ảnh mẫu"
          hint="Chụp con mẫu ghim trên lệnh"
          photo={product.photos.sample}
          pending={null}
          busy={uploadingKind === 'sample'}
          error={photoErrors.sample}
          onSelect={can('products.edit') ? (file) => void handlePhoto('sample', file) : undefined}
        />
      </div>

      {product.photos.legacy.length > 0 && (
        <section className="card">
          <h2 className="card-title">Ảnh cũ (từ Google Drive)</h2>
          <div className="legacy-grid">
            {product.photos.legacy.map((photo) => (
              <a key={photo.id} href={photo.viewUrl} target="_blank" rel="noreferrer">
                <img src={photo.thumbUrl} alt="Ảnh cũ" loading="lazy" />
              </a>
            ))}
          </div>
        </section>
      )}

      </div>

      <div>
      <section className="card">
        <h2 className="card-title">
          <Info aria-hidden="true" />
          Thông tin
        </h2>
      <dl className="field-list">
        {filled.map((column) => (
          <div key={column.key}>
            <dt>{column.label}</dt>
            <dd>
              <ProductCell product={product} column={column} currencies={catalogs.data?.currencies ?? []} />
            </dd>
          </div>
        ))}
      </dl>

      {empty.length > 0 && (
        <p className="muted small">Cột trống: {empty.map((column) => column.label).join(', ')}</p>
      )}
      </section>

      <p className="muted small">
        Tạo {formatDateTime(product.createdAt)}
        {product.createdByName ? ` bởi ${product.createdByName}` : ''} · Sửa lần cuối {formatDateTime(product.updatedAt)}
        {product.updatedByName ? ` bởi ${product.updatedByName}` : ''}
      </p>

      <details className="card" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
        <summary>
          <History aria-hidden="true" width={16} height={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          Lịch sử thay đổi
        </summary>
        {history.isPending && historyOpen && <p className="muted">Đang tải…</p>}
        {history.isError && <p className="form-error">{history.error.message}</p>}
        {history.data && <HistoryList entries={history.data} />}
      </details>
      </div>
      </div>
    </article>
  )
}

function hasValue(product: Product, key: string): boolean {
  if (key === 'price') return product.priceAmount !== null
  const value = (product as unknown as Record<string, unknown>)[key]
  return value !== null && value !== undefined && value !== ''
}

function HistoryList({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return <p className="muted">Chưa có thay đổi nào được ghi lại.</p>
  return (
    <ol className="history-list">
      {entries.map((entry) => {
        const changed = Array.isArray(entry.details.changed) ? (entry.details.changed as string[]) : []
        return (
          <li key={entry.id}>
            <span className="num">{formatDateTime(entry.occurredAt)}</span>
            <strong>{actionLabels[entry.action] ?? entry.action}</strong>
            <span>{entry.actorName ?? 'Hệ thống'}</span>
            {changed.length > 0 && (
              <span className="muted">
                {changed
                  .map((key) => productColumns.find((column) => column.key === key)?.label ?? key)
                  .join(', ')}
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
