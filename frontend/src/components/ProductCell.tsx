import type { Currency, Product } from '../api/types'
import type { ProductColumn } from '../fields'
import { columnValue } from '../fields'
import { formatDate, formatDateTime, formatPrice } from '../lib/format'
import { ProductThumb } from './ProductThumb'
import { t } from '../lib/i18n'

/** Allow only web links to be clickable; everything else from the sheet is plain text. */
export function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export function ProductCell({
  product,
  column,
  currencies,
}: {
  product: Product
  column: ProductColumn
  currencies: Currency[]
}) {
  switch (column.kind) {
    case 'photo':
      return <ProductThumb product={product} size={44} />
    case 'price': {
      const decimals = currencies.find((currency) => currency.code === product.priceCurrency)?.decimals ?? 0
      return <span className="num">{formatPrice(product.priceAmount, product.priceCurrency, decimals)}</span>
    }
    case 'datetime':
      return <span className="num">{formatDateTime(columnValue(product, column.key) as string | null)}</span>
    case 'date':
      return <span className="num">{formatDate(columnValue(product, column.key) as string | null)}</span>
    case 'boolean': {
      const value = columnValue(product, column.key) as boolean | null
      return value === null ? null : <span>{value ? t('cell.approved') : t('cell.notApproved')}</span>
    }
    case 'number': {
      const value = columnValue(product, column.key) as number | null
      return value === null ? null : <span className="num">{value.toLocaleString('vi-VN')}</span>
    }
    case 'code': {
      const value = columnValue(product, column.key) as string | null
      if (column.key === 'mCode' && product.mCodeLegacyDuplicate) {
        return (
          <span className="code">
            {value} <span className="badge warn">{t('cell.duplicate')}</span>
          </span>
        )
      }
      return <span className="code">{value}</span>
    }
    default: {
      const value = columnValue(product, column.key) as string | null
      if (!value) return null
      const href = column.key === 'legacyPicUrl' ? safeHttpUrl(value) : null
      return href ? (
        <a href={href} target="_blank" rel="noreferrer noopener" onClick={(event) => event.stopPropagation()}>
          {t('cell.openLink')}
        </a>
      ) : (
        <span>{value}</span>
      )
    }
  }
}
