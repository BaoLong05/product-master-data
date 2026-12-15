import { Link } from 'react-router'
import type { Product } from '../api/types'
import { ProductThumb } from './ProductThumb'
import { t } from '../lib/i18n'

/** One item in a photo grid; the whole tile opens the item. */
export function ProductTile({ product }: { product: Product }) {
  return (
    <Link to={`/products/${product.id}`} className="product-tile">
      <span className="tile-photo">
        <ProductThumb product={product} fill />
        {product.mCodeLegacyDuplicate && <span className="badge warn">{t('tile.duplicate')}</span>}
      </span>
      <span className="tile-body">
        <span className="tile-title code">{product.mCode ?? t('tile.noMCode')}</span>
        <span className="tile-sub">{product.customerName ?? product.itemName ?? product.note ?? '—'}</span>
        <span className="tile-meta">
          {product.itemCode && <span className="badge neutral">{product.itemCode}</span>}
          {product.productType && <span className="badge accent">{product.productType}</span>}
          {product.region && <span className="badge neutral">{t('tile.area', { region: product.region })}</span>}
        </span>
      </span>
    </Link>
  )
}
