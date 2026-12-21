import { Link } from 'react-router'
import type { Product } from '../api/types'
import { ProductThumb } from './ProductThumb'
import { t } from '../lib/i18n'

type Selection = { selected: boolean; onToggle: () => void }

/** One item in a photo grid; the whole tile opens the item, or ticks it while choosing items. */
export function ProductTile({ product, selection }: { product: Product; selection?: Selection }) {
  const body = (
    <>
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
    </>
  )
  if (selection) {
    return (
      <label className={`product-tile selectable${selection.selected ? ' selected' : ''}`}>
        <input
          type="checkbox"
          className="tile-check"
          checked={selection.selected}
          onChange={selection.onToggle}
          aria-label={product.itemCode ?? product.mCode ?? t('tile.noMCode')}
        />
        {body}
      </label>
    )
  }
  return (
    <Link to={`/products/${product.id}`} className="product-tile">
      {body}
    </Link>
  )
}
