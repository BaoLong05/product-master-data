import { ChevronLeft, ChevronRight } from 'lucide-react'
import { t } from '../lib/i18n'

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  unit = 'items',
}: {
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
  /** What is being counted in "1–30 / 408 …". */
  unit?: 'items' | 'companies'
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <nav className="pagination" aria-label={t('pager.label')}>
      <span className="muted">
        {t(unit === 'companies' ? 'pager.rangeCompanies' : 'pager.range', { from: from.toLocaleString('vi-VN'), to: to.toLocaleString('vi-VN'), total: total.toLocaleString('vi-VN') })}
      </span>
      <div className="pagination-buttons">
        <button type="button" className="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden="true" />
          {t('pager.previous')}
        </button>
        <span aria-live="polite">
          {t('pager.page', { page, pages })}
        </span>
        <button type="button" className="button" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {t('pager.next')}
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </nav>
  )
}
