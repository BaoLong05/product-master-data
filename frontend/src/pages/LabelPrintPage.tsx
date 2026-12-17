import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeft, Printer, Search } from 'lucide-react'
import { NO_CUSTOMER, useLabels, type LabelItem } from '../api/queries'
import { foldUpper } from '../lib/text'
import { t } from '../lib/i18n'

/** Cards on one A4 sheet: 2 across, 4 down (the size the shop already cuts). */
export const PER_SHEET = 8

/** Split the cards into A4 sheets, leaving `skip` empty places at the start of the first one. */
export function toSheets<T>(items: T[], skip: number): (T | null)[][] {
  const cells: (T | null)[] = [...Array<null>(Math.min(Math.max(skip, 0), PER_SHEET - 1)).fill(null), ...items]
  const sheets: (T | null)[][] = []
  for (let start = 0; start < cells.length; start += PER_SHEET) {
    const sheet = cells.slice(start, start + PER_SHEET)
    sheets.push([...sheet, ...Array<null>(PER_SHEET - sheet.length).fill(null)])
  }
  return sheets
}

/** Print sample cards: a whole company (?customer=) or chosen items (?ids=1,2,3). */
export function LabelPrintPage() {
  const [search] = useSearchParams()
  const ids = search.get('ids')
  const customer = search.has('customer') ? search.get('customer') || NO_CUSTOMER : null
  const labels = useLabels(ids ? { ids } : { customer: customer ?? NO_CUSTOMER })
  const items = useMemo(() => labels.data?.items ?? [], [labels.data])

  const [excluded, setExcluded] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState('')
  const [skip, setSkip] = useState(0)

  const chosen = items.filter((item) => !excluded.has(item.id))
  const sheets = toSheets(chosen, skip)
  const title = ids
    ? chosen.length === 1
      ? t('labels.titleOne', { code: chosen[0]?.itemCode ?? chosen[0]?.mCode ?? '' })
      : t('labels.titleChosen', { count: items.length })
    : customer === NO_CUSTOMER
      ? t('shelf.noCustomer')
      : (customer ?? '')
  const back = ids && items.length === 1 ? `/products/${items[0]!.id}` : customer !== null ? `/?customer=${encodeURIComponent(customer)}` : '/'

  useEffect(() => {
    document.title = `${t('labels.pageTitle')} · ${title}`
  }, [title])

  const needle = foldUpper(filter.trim())
  const shown = needle
    ? items.filter((item) => foldUpper(`${item.mCode ?? ''} ${item.itemCode ?? ''} ${item.itemName ?? ''} ${item.discName ?? ''}`).includes(needle))
    : items

  const toggle = (id: number) =>
    setExcluded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const setMany = (list: LabelItem[], include: boolean) =>
    setExcluded((current) => {
      const next = new Set(current)
      for (const item of list) {
        if (include) next.delete(item.id)
        else next.add(item.id)
      }
      return next
    })

  return (
    <div className="labels-page">
      <aside className="labels-side no-print">
        <Link to={back} className="button ghost labels-back">
          <ArrowLeft aria-hidden="true" />
          {t('print.back')}
        </Link>
        <div>
          <p className="labels-kicker">{t('labels.pageTitle')}</p>
          <h1 className="labels-title">{title}</h1>
        </div>

        {labels.isPending && <p className="page-status">{t('app.loading')}</p>}
        {labels.isError && <p className="form-error">{labels.error.message}</p>}

        {labels.data && (
          <>
            <button type="button" className="button primary labels-print" onClick={() => window.print()} disabled={chosen.length === 0}>
              <Printer aria-hidden="true" />
              {t('labels.print', { count: chosen.length, sheets: chosen.length ? sheets.length : 0 })}
            </button>

            <fieldset className="labels-start">
              <legend>{t('labels.startAt')}</legend>
              <div className="labels-slots" role="radiogroup" aria-label={t('labels.startAt')}>
                {Array.from({ length: PER_SHEET }, (_, slot) => (
                  <button
                    key={slot}
                    type="button"
                    role="radio"
                    aria-checked={skip === slot}
                    aria-label={t('labels.slot', { n: slot + 1 })}
                    className={slot < skip ? 'used' : undefined}
                    onClick={() => setSkip(slot)}
                  >
                    {slot + 1}
                  </button>
                ))}
              </div>
              <small className="muted">{t('labels.startHint')}</small>
            </fieldset>

            {items.length > 1 && (
              <div className="labels-pick">
                <div className="labels-pick-head">
                  <strong>{t('labels.chosen', { chosen: chosen.length, total: items.length })}</strong>
                  <span>
                    <button type="button" className="link-button" onClick={() => setMany(shown, true)}>
                      {t('labels.all')}
                    </button>
                    {' · '}
                    <button type="button" className="link-button" onClick={() => setMany(shown, false)}>
                      {t('labels.none')}
                    </button>
                  </span>
                </div>
                <label className="search labels-filter">
                  <Search aria-hidden="true" />
                  <span className="visually-hidden">{t('labels.filter')}</span>
                  <input type="search" value={filter} placeholder={t('labels.filter')} onChange={(event) => setFilter(event.target.value)} />
                </label>
                <ul className="labels-list">
                  {shown.map((item) => (
                    <li key={item.id}>
                      <label>
                        <input type="checkbox" checked={!excluded.has(item.id)} onChange={() => toggle(item.id)} />
                        <span>
                          <strong className="code">{item.itemCode ?? item.mCode ?? '—'}</strong>
                          <small className="muted">{[item.mCode, item.itemName].filter(Boolean).join(' · ')}</small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </aside>

      <main className="labels-preview">
        {labels.data && chosen.length === 0 && <p className="page-status no-print">{t('labels.nothing')}</p>}
        {chosen.length > 0 &&
          sheets.map((sheet, index) => (
            <section key={index} className="label-sheet" aria-label={t('labels.sheet', { n: index + 1, total: sheets.length })}>
              {sheet.map((item, slot) => (item ? <SampleCard key={item.id} item={item} /> : <div key={`blank-${slot}`} className="sample-card blank" />))}
            </section>
          ))}
      </main>
    </div>
  )
}

/** One card. The disc code is left off when the item has none. */
export function SampleCard({ item }: { item: LabelItem }) {
  const disc = item.discName?.trim() ? item.discName : null
  const date = item.date ? item.date.split('-').reverse().join('/') : null
  return (
    <article className="sample-card">
      <header className="sample-card-head">
        <div className="sample-card-id">
          <span className="sample-card-caption">SAMPLE CODE</span>
          <strong className="sample-card-code">{item.itemCode ?? item.mCode ?? '—'}</strong>
          <span className="sample-card-customer">{item.customerName ?? ''}</span>
        </div>
        {item.customerLetter && (
          <div className="sample-card-letter" aria-label={`HỌC ${item.customerLetter}`}>
            <span>HỌC</span>
            <b>{item.customerLetter}</b>
          </div>
        )}
      </header>

      <section className="sample-card-name">
        <span className="sample-card-caption">ITEM NAME</span>
        <p>{item.itemName ?? '—'}</p>
      </section>

      <dl className="sample-card-grid">
        <div className={`cell code${disc ? '' : ' wide'}`}>
          <dt>CUSTOMER CODE</dt>
          <dd>{item.mCode ?? '—'}</dd>
        </div>
        {disc && (
          <div className="cell code disc">
            <dt>MÃ ĐĨA</dt>
            <dd>{disc}</dd>
          </div>
        )}
        <div className="cell">
          <dt>TYPE</dt>
          <dd>{item.productType ?? '—'}</dd>
        </div>
        <div className="cell status">
          <dt>SAMPLE TYPE</dt>
          <dd>{item.status ?? '—'}</dd>
        </div>
        <div className="cell code">
          <dt>DATE</dt>
          <dd>{date ?? '—'}</dd>
        </div>
      </dl>
    </article>
  )
}
