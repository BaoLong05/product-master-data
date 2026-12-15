import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { useProduct } from '../api/queries'
import { formatDate } from '../lib/format'
import { t } from '../lib/i18n'

/** A4 page with the order-sheet photo and the item's codes; opens the print dialog once loaded. */
export function PrintOrderPage() {
  const productId = Number(useParams().id)
  const product = useProduct(productId)
  const photo = product.data?.photos.order ?? null

  useEffect(() => {
    document.title = product.data?.mCode ? t('print.titleFor', { code: product.data.mCode }) : t('print.title')
  }, [product.data])

  if (product.isPending) return <p className="page-status">{t('app.loading')}</p>
  if (product.isError) return <p className="form-error">{product.error.message}</p>

  const item = product.data
  return (
    <div className="print-page">
      <div className="print-toolbar no-print">
        <Link to={`/products/${item.id}`} className="button ghost">
          {t('print.back')}
        </Link>
        <button type="button" className="button primary" onClick={() => window.print()} disabled={!photo}>
          {t('print.print')}
        </button>
      </div>
      <header className="print-head">
        <strong className="code">{item.mCode ?? '—'}</strong>
        <span className="code">{item.itemCode ?? ''}</span>
        <span>{item.customerName ?? ''}</span>
        <span>{formatDate(item.sampleSavedDate)}</span>
      </header>
      {photo ? (
        <img
          className="print-photo"
          src={photo.originalUrl}
          alt={t('print.photoAlt', { code: item.mCode ?? '' })}
          onLoad={() => window.setTimeout(() => window.print(), 100)}
        />
      ) : (
        <p>{t('print.noPhoto')}</p>
      )}
    </div>
  )
}
