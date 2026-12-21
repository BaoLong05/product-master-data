import { useState } from 'react'
import { History, Info, Pencil, Printer, Tags, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { useCatalogs, useDeleteProduct, useProduct, useProductHistory, useUploadPhoto } from '../api/queries'
import type { HistoryEntry, Photo, Product } from '../api/types'
import { useAuth } from '../auth/auth'
import { useImageViewer } from '../components/ImageViewer'
import { PhotoSlot } from '../components/PhotoSlot'
import { ProductCell } from '../components/ProductCell'
import { productColumns } from '../fields'
import { formatDateTime } from '../lib/format'
import { prepareImage, rotateSavedImage } from '../lib/image'
import { t } from '../lib/i18n'

/** History actions that have a label (text key history.<action>). */
const knownActions = new Set(['product.created', 'product.updated', 'product.deleted', 'product.imported', 'photo.uploaded', 'photo.linked'])

export function ProductDetailPage() {
  const productId = Number(useParams().id)
  const product = useProduct(productId)

  if (product.isPending) return <p className="page-status" role="status">{t('app.loading')}</p>
  if (product.isError) {
    return (
      <div className="empty">
        <p className="form-error">{product.error.message}</p>
        <Link to="/" className="button">
          {t('detail.backToCatalog')}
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
  const view = useImageViewer()

  /** All of the item's photos in one viewer (arrows move between them), starting at `start`. */
  function openPhoto(start: Photo | null) {
    const titled: [Photo | null, string][] = [
      [product.photos.order, t('photo.order')],
      [product.photos.sample, t('photo.sample')],
      ...product.photos.legacy.map((photo, index): [Photo, string] => [photo, t('detail.otherPhotoN', { n: index + 1 })]),
    ]
    const photos = titled.filter((entry): entry is [Photo, string] => entry[0] !== null)
    const title = product.mCode ?? product.itemCode ?? ''
    view(
      photos.map(([photo, label]) => ({ src: photo.viewUrl, original: photo.originalUrl, title: title ? `${label} · ${title}` : label })),
      Math.max(0, photos.findIndex(([photo]) => photo.id === start?.id)),
    )
  }

  async function handlePhoto(kind: 'order' | 'sample', file: File) {
    setUploadingKind(kind)
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    try {
      await upload.mutateAsync({ kind, file: await prepareImage(file) })
    } catch (error) {
      setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? error.message : t('detail.uploadFailed') }))
    } finally {
      setUploadingKind(null)
    }
  }

  async function handleRotate(kind: 'order' | 'sample', degrees: 90 | -90) {
    const saved = product?.photos[kind]
    if (!saved) return
    setUploadingKind(kind)
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    try {
      await upload.mutateAsync({ kind, file: await rotateSavedImage(saved.originalUrl, degrees) })
    } catch (error) {
      setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? `${t('photo.rotateFailed')}: ${error.message}` : t('photo.rotateFailed') }))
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
      setDeleteError(error instanceof Error ? error.message : t('detail.deleteFailed'))
    }
  }

  const fields = productColumns.filter((column) => column.kind !== 'photo')
  const filled = fields.filter((column) => hasValue(product, column.key))
  const empty = fields.filter((column) => !hasValue(product, column.key))

  return (
    <article className="detail">
      <header className="detail-head">
        <div>
          <p className="muted">{product.customerName ?? t('shelf.noCustomer')}</p>
          <h1 className="page-title code">{product.mCode ?? t('tile.noMCode')}</h1>
          <div className="tile-meta">
            {product.itemCode && <span className="badge neutral">{product.itemCode}</span>}
            {product.productType && <span className="badge accent">{product.productType}</span>}
            {product.mCodeLegacyDuplicate && <span className="badge warn">{t('detail.legacyDuplicate')}</span>}
          </div>
        </div>
        <div className="toolbar-actions">
          {can('products.edit') && (
            <Link to={`/products/${product.id}/edit`} className="button primary">
              <Pencil aria-hidden="true" />
              {t('detail.edit')}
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
            {t('detail.printOrder')}
          </Link>
          <Link to={`/print/labels?ids=${product.id}`} className="button">
            <Tags aria-hidden="true" />
            {t('labels.printCard')}
          </Link>
          {can('products.delete') && (
            <button type="button" className="button danger-ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 aria-hidden="true" />
              {t('detail.delete')}
            </button>
          )}
        </div>
      </header>

      {confirmDelete && (
        <div className="panel confirm" role="alertdialog" aria-labelledby="confirm-delete-title">
          <p id="confirm-delete-title">
            {t('detail.confirmDeleteBefore')} <strong className="code">{product.mCode ?? product.id}</strong>
            {t('detail.confirmDeleteAfter')}
          </p>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <div className="form-actions">
            <button type="button" className="button danger" onClick={handleDelete} disabled={remove.isPending}>
              {t('detail.deleteItem')}
            </button>
            <button type="button" className="button ghost" onClick={() => setConfirmDelete(false)}>
              {t('detail.keep')}
            </button>
          </div>
        </div>
      )}

      <div className="detail-layout">
      <div>
      <div className="photo-pair">
        <PhotoSlot
          label={t('photo.order')}
          kind="order"
          hint={t('detail.orderHint')}
          photo={product.photos.order}
          pending={null}
          busy={uploadingKind === 'order'}
          error={photoErrors.order}
          onSelect={can('products.edit') ? (file) => void handlePhoto('order', file) : undefined}
          onRotate={can('products.edit') ? (degrees) => void handleRotate('order', degrees) : undefined}
          onOpen={() => openPhoto(product.photos.order)}
        />
        <PhotoSlot
          label={t('photo.sample')}
          hint={t('detail.sampleHint')}
          photo={product.photos.sample}
          pending={null}
          busy={uploadingKind === 'sample'}
          error={photoErrors.sample}
          onSelect={can('products.edit') ? (file) => void handlePhoto('sample', file) : undefined}
          onRotate={can('products.edit') ? (degrees) => void handleRotate('sample', degrees) : undefined}
          onOpen={() => openPhoto(product.photos.sample)}
        />
      </div>

      {product.photos.legacy.length > 0 && (
        <section className="card">
          <h2 className="card-title">{t('detail.otherPhotos')}</h2>
          <div className="legacy-grid">
            {product.photos.legacy.map((photo) => (
              <button key={photo.id} type="button" className="legacy-thumb" onClick={() => openPhoto(photo)}>
                <img src={photo.thumbUrl} alt={t('photo.other')} loading="lazy" />
              </button>
            ))}
          </div>
        </section>
      )}

      </div>

      <div>
      <section className="card">
        <h2 className="card-title">
          <Info aria-hidden="true" />
          {t('detail.info')}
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
        <p className="muted small">{t('detail.emptyColumns', { columns: empty.map((column) => column.label).join(', ') })}</p>
      )}
      </section>

      <p className="muted small">
        {t('detail.created', { when: formatDateTime(product.createdAt) })}
        {product.createdByName ? t('detail.by', { name: product.createdByName }) : ''}
        {t('detail.updated', { when: formatDateTime(product.updatedAt) })}
        {product.updatedByName ? t('detail.by', { name: product.updatedByName }) : ''}
      </p>

      <details className="card" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
        <summary>
          <History aria-hidden="true" width={16} height={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          {t('detail.history')}
        </summary>
        {history.isPending && historyOpen && <p className="muted">{t('app.loading')}</p>}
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
  if (entries.length === 0) return <p className="muted">{t('detail.noHistory')}</p>
  return (
    <ol className="history-list">
      {entries.map((entry) => {
        const changed = Array.isArray(entry.details.changed) ? (entry.details.changed as string[]) : []
        return (
          <li key={entry.id}>
            <span className="num">{formatDateTime(entry.occurredAt)}</span>
            <strong>{knownActions.has(entry.action) ? t(`history.${entry.action}`) : entry.action}</strong>
            <span>{entry.actorName ?? t('detail.system')}</span>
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
