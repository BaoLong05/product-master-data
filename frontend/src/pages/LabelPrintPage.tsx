import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeft, Building2, Plus, Printer, Search, Tag, X } from 'lucide-react'
import { NO_CUSTOMER, useFolders, useLabels, useProductList, type LabelItem } from '../api/queries'
import { useDebouncedValue } from '../lib/hooks'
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

type Group = { key: string; label: string; items: LabelItem[] }
type Mode = 'all' | 'pick'

/** The ids in ?ids=1,2,3 (bad parts ignored). */
function readIds(value: string | null): number[] {
  return [...new Set((value ?? '').split(',').map((part) => Number(part.trim())).filter((id) => Number.isInteger(id) && id > 0))]
}

const groupKey = (item: LabelItem) => item.customerName ?? NO_CUSTOMER

/**
 * Print sample cards from any mix of whole companies (?customer=A&customer=B) and single items (?ids=1,2).
 * Each company prints whole, or only the items ticked in it.
 */
export function LabelPrintPage() {
  const [search, setSearch] = useSearchParams()
  const searchKey = search.toString()
  const source = useMemo(() => {
    const params = new URLSearchParams(searchKey)
    return { customers: [...new Set(params.getAll('customer').map((value) => value || NO_CUSTOMER))], ids: readIds(params.get('ids')) }
  }, [searchKey])
  const { customers, ids } = source
  const empty = customers.length === 0 && ids.length === 0
  const labels = useLabels(source)
  const items = useMemo(() => (empty ? [] : (labels.data?.items ?? [])), [labels.data, empty])

  const [modes, setModes] = useState<Record<string, Mode>>({})
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState('')
  const [skip, setSkip] = useState(0)

  const groups = useMemo(() => {
    const byKey = new Map<string, Group>()
    for (const item of items) {
      const key = groupKey(item)
      const group = byKey.get(key) ?? { key, label: item.customerName ?? t('shelf.noCustomer'), items: [] }
      group.items.push(item)
      byKey.set(key, group)
    }
    return [...byKey.values()]
  }, [items])

  const modeOf = (key: string): Mode => modes[key] ?? 'all'
  const isChosen = (item: LabelItem) => modeOf(groupKey(item)) === 'all' || picked.has(item.id)
  const chosen = items.filter(isChosen)
  const sheets = toSheets(chosen, skip)

  const onlyCompany = customers.length === 1 && ids.length === 0 ? customers[0]! : null
  const title = empty
    ? t('labels.emptyTitle')
    : onlyCompany !== null
      ? onlyCompany === NO_CUSTOMER
        ? t('shelf.noCustomer')
        : onlyCompany
      : customers.length === 0 && items.length === 1
        ? t('labels.titleOne', { code: items[0]?.itemCode ?? items[0]?.mCode ?? '' })
        : t('labels.titleMixed', { companies: groups.length, count: items.length })
  const back =
    onlyCompany !== null
      ? `/?customer=${encodeURIComponent(onlyCompany)}`
      : customers.length === 0 && ids.length === 1
        ? `/products/${ids[0]}`
        : '/'

  useEffect(() => {
    document.title = `${t('labels.pageTitle')} · ${title}`
  }, [title])

  function writeSource(nextCustomers: string[], nextIds: number[]) {
    const next = new URLSearchParams()
    for (const customer of nextCustomers) next.append('customer', customer)
    if (nextIds.length) next.set('ids', nextIds.join(','))
    setSearch(next, { replace: true })
  }
  const addCompany = (key: string) => !customers.includes(key) && writeSource([...customers, key], ids)
  const addItem = (id: number) => !ids.includes(id) && writeSource(customers, [...ids, id])
  function removeGroup(group: Group) {
    const inGroup = new Set(group.items.map((item) => item.id))
    writeSource(
      customers.filter((customer) => customer !== group.key),
      ids.filter((id) => !inGroup.has(id)),
    )
  }

  const setMode = (key: string, mode: Mode) => setModes((current) => ({ ...current, [key]: mode }))
  const toggle = (id: number) =>
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const pickMany = (list: LabelItem[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current)
      for (const item of list) {
        if (on) next.add(item.id)
        else next.delete(item.id)
      }
      return next
    })

  const needle = foldUpper(filter.trim())
  const matches = (item: LabelItem) =>
    !needle || foldUpper(`${item.mCode ?? ''} ${item.itemCode ?? ''} ${item.itemName ?? ''} ${item.discName ?? ''}`).includes(needle)
  const anyPicking = groups.some((group) => modeOf(group.key) === 'pick')
  const inList = useMemo(() => ({ customers: new Set(customers), ids: new Set(items.map((item) => item.id)) }), [customers, items])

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

        {labels.isPending && !empty && <p className="page-status">{t('app.loading')}</p>}
        {labels.isError && <p className="form-error">{labels.error.message}</p>}

        {items.length > 0 && (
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

            <div className="labels-pick">
              <div className="labels-pick-head">
                <strong>{t('labels.chosen', { chosen: chosen.length, total: items.length })}</strong>
              </div>
              {anyPicking && (
                <label className="search labels-filter">
                  <Search aria-hidden="true" />
                  <span className="visually-hidden">{t('labels.filter')}</span>
                  <input type="search" value={filter} placeholder={t('labels.filter')} onChange={(event) => setFilter(event.target.value)} />
                </label>
              )}
              <ul className="labels-groups">
                {groups.map((group) => {
                  const mode = modeOf(group.key)
                  const count = mode === 'all' ? group.items.length : group.items.filter((item) => picked.has(item.id)).length
                  const shown = group.items.filter(matches)
                  return (
                    <li key={group.key} className="labels-group" aria-label={group.label}>
                      <div className="labels-group-head">
                        <span className="labels-group-name">
                          <strong>{group.label}</strong>
                          <small className="muted">{t('labels.groupCount', { chosen: count, total: group.items.length })}</small>
                        </span>
                        <button
                          type="button"
                          className="button ghost icon-button labels-remove"
                          onClick={() => removeGroup(group)}
                          aria-label={t('labels.remove', { name: group.label })}
                          title={t('labels.remove', { name: group.label })}
                        >
                          <X aria-hidden="true" />
                        </button>
                      </div>
                      {group.items.length > 1 && (
                        <div className="segmented labels-mode" role="group" aria-label={t('labels.modeFor', { name: group.label })}>
                          <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode(group.key, 'all')}>
                            {t('labels.modeAll')}
                          </button>
                          <button type="button" aria-pressed={mode === 'pick'} onClick={() => setMode(group.key, 'pick')}>
                            {t('labels.modePick')}
                          </button>
                        </div>
                      )}
                      {mode === 'pick' && (
                        <>
                          <div className="labels-group-tools">
                            <button type="button" className="link-button" onClick={() => pickMany(shown, true)}>
                              {t('labels.all')}
                            </button>
                            {' · '}
                            <button type="button" className="link-button" onClick={() => pickMany(shown, false)}>
                              {t('labels.none')}
                            </button>
                          </div>
                          <ul className="labels-list">
                            {shown.map((item) => (
                              <li key={item.id}>
                                <label>
                                  <input type="checkbox" checked={picked.has(item.id)} onChange={() => toggle(item.id)} />
                                  <span>
                                    <strong className="code">{item.itemCode ?? item.mCode ?? '—'}</strong>
                                    <small className="muted">{[item.mCode, item.itemName].filter(Boolean).join(' · ')}</small>
                                  </span>
                                </label>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          </>
        )}

        <AddToPrint inList={inList} onAddCompany={addCompany} onAddItem={addItem} open={empty} />
      </aside>

      <main className="labels-preview">
        {empty && <p className="page-status no-print">{t('labels.emptyHint')}</p>}
        {!empty && labels.data && chosen.length === 0 && <p className="page-status no-print">{t('labels.nothing')}</p>}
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

/** Search for more companies or single items to put on the same print run. */
function AddToPrint({
  inList,
  onAddCompany,
  onAddItem,
  open: startOpen,
}: {
  inList: { customers: Set<string>; ids: Set<number> }
  onAddCompany: (key: string) => void
  onAddItem: (id: number) => void
  open: boolean
}) {
  const [open, setOpen] = useState(startOpen)
  const [tab, setTab] = useState<'company' | 'item'>('company')
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 250)
  const folders = useFolders(q, 'name')
  const products = useProductList(
    { q, page: 1, pageSize: 10, sort: 'itemCode', dir: 'asc', filters: {}, duplicates: false, noPhoto: false, customer: null },
    open && tab === 'item' && q.length > 0,
  )

  if (!open && !startOpen) {
    return (
      <button type="button" className="button labels-add-open" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t('labels.addMore')}
      </button>
    )
  }

  return (
    <section className="labels-add" aria-label={t('labels.addTitle')}>
      <strong>{t('labels.addTitle')}</strong>
      <div className="segmented" role="group" aria-label={t('labels.addTitle')}>
        <button type="button" aria-pressed={tab === 'company'} onClick={() => setTab('company')}>
          <Building2 aria-hidden="true" />
          {t('labels.addCompany')}
        </button>
        <button type="button" aria-pressed={tab === 'item'} onClick={() => setTab('item')}>
          <Tag aria-hidden="true" />
          {t('labels.addItem')}
        </button>
      </div>
      <label className="search labels-filter">
        <Search aria-hidden="true" />
        <span className="visually-hidden">{tab === 'company' ? t('labels.findCompany') : t('labels.findItem')}</span>
        <input
          type="search"
          value={query}
          placeholder={tab === 'company' ? t('labels.findCompany') : t('labels.findItem')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <ul className="labels-results">
        {tab === 'company' &&
          (folders.data ?? []).slice(0, 12).map((folder) => {
            const key = folder.name ?? NO_CUSTOMER
            const added = inList.customers.has(key)
            const name = folder.name ?? t('shelf.noCustomer')
            return (
              <li key={key}>
                <span>
                  <strong>{name}</strong>
                  <small className="muted">{t('labels.cardCount', { count: folder.itemCount })}</small>
                </span>
                <button type="button" className="button" disabled={added} onClick={() => onAddCompany(key)} aria-label={added ? `${name}: ${t('labels.added')}` : t('labels.addNamed', { name })}>
                  {added ? t('labels.added') : t('labels.add')}
                </button>
              </li>
            )
          })}
        {tab === 'item' && q.length === 0 && <li className="muted small">{t('labels.findItemHint')}</li>}
        {tab === 'item' &&
          q.length > 0 &&
          (products.data?.items ?? []).map((product) => {
            const code = product.itemCode ?? product.mCode ?? `#${product.id}`
            const added = inList.ids.has(product.id)
            return (
              <li key={product.id}>
                <span>
                  <strong className="code">{code}</strong>
                  <small className="muted">{[product.customerName, product.itemName].filter(Boolean).join(' · ')}</small>
                </span>
                <button type="button" className="button" disabled={added} onClick={() => onAddItem(product.id)} aria-label={added ? `${code}: ${t('labels.added')}` : t('labels.addNamed', { name: code })}>
                  {added ? t('labels.added') : t('labels.add')}
                </button>
              </li>
            )
          })}
        {tab === 'item' && q.length > 0 && products.data && products.data.items.length === 0 && <li className="muted small">{t('labels.noMatch')}</li>}
      </ul>
    </section>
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
