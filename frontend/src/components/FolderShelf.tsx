import { Link } from 'react-router'
import { BookOpen, CircleAlert } from 'lucide-react'
import { NO_CUSTOMER } from '../api/queries'
import type { Folder } from '../api/types'
import { formatDay } from '../lib/format'
import { t } from '../lib/i18n'

/** A steady colour for a company's spine, so the same company always looks the same. */
function spineColour(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `hsl(${hash % 360} 55% 45%)`
}

export function folderLink(name: string | null): string {
  return `/?customer=${encodeURIComponent(name ?? NO_CUSTOMER)}`
}

/** Companies as books on a shelf: the cover shows the name and a few of its samples. */
export function FolderShelf({ folders }: { folders: Folder[] }) {
  return (
    <ul className="shelf" aria-label={t('shelf.label')}>
      {folders.map((folder) => {
        const title = folder.name ?? t('shelf.noCustomer')
        return (
          <li key={folder.name ?? NO_CUSTOMER}>
            <Link to={folderLink(folder.name)} className="book" style={{ '--spine': spineColour(title) } as React.CSSProperties}>
              <span className="book-cover" aria-hidden="true">
                {folder.covers.length > 0 ? (
                  folder.covers.map((url, index) => <img key={url} src={url} alt="" loading="lazy" className={`page-${index}`} />)
                ) : (
                  <span className="book-letter">{title.trim().charAt(0).toUpperCase() || '?'}</span>
                )}
              </span>
              <span className="book-body">
                <strong className="book-title">{title}</strong>
                <span className="book-meta">
                  <span>
                    <BookOpen aria-hidden="true" />
                    {t(folder.itemCount === 1 ? 'shelf.itemsOne' : 'shelf.items', { count: folder.itemCount.toLocaleString('vi-VN') })}
                  </span>
                  {folder.lastEnteredAt && <span title={t('shelf.lastEntered')}>{formatDay(folder.lastEnteredAt)}</span>}
                </span>
                {folder.duplicateCount > 0 && (
                  <span className="badge warn">
                    <CircleAlert aria-hidden="true" />
                    {t('shelf.duplicates', { count: folder.duplicateCount })}
                  </span>
                )}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
