import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Building2, CheckCircle2, Plus, Search, X } from 'lucide-react'
import { ApiError, apiJson } from '../api/client'
import { NO_CUSTOMER, useCatalogs, useFolders, useLabels, type LabelItem } from '../api/queries'
import { useAuth } from '../auth/auth'
import { useDebouncedValue } from '../lib/hooks'
import { customerLetter, foldUpper, suggestCodePrefix } from '../lib/text'
import { t } from '../lib/i18n'

type Mode = 'all' | 'pick'
type Group = { key: string; label: string; items: LabelItem[] }

export type MoveInput = {
  fromCustomers: string[]
  ids: number[]
  toCustomerId: number | null
  newCustomer: { name: string; codePrefix: string; letter: string } | null
  hideEmptied: boolean
}
export type MoveResult = { moved: number; customerId: number; customerName: string; hidden: string[] }

const keyOf = (item: LabelItem) => item.customerName ?? NO_CUSTOMER
const labelOf = (key: string) => (key === NO_CUSTOMER ? t('shelf.noCustomer') : key)

/**
 * "Gộp / tách công ty": move whole companies (merge) or chosen items (split) to an existing company
 * or a new one. Item codes stay as they are.
 */
export function CompanyMovePage() {
  const { can } = useAuth()
  const client = useQueryClient()
  const [search, setSearch] = useSearchParams()
  const searchKey = search.toString()
  const sources = useMemo(() => [...new Set(new URLSearchParams(searchKey).getAll('from').map((value) => value || NO_CUSTOMER))], [searchKey])
  const labels = useLabels({ customers: sources, ids: [] })
  const items = useMemo(() => (sources.length ? (labels.data?.items ?? []) : []), [labels.data, sources.length])
  const catalogs = useCatalogs()

  const [modes, setModes] = useState<Record<string, Mode>>({})
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState('')
  const [targetKind, setTargetKind] = useState<'existing' | 'new'>('existing')
  const [targetId, setTargetId] = useState<number | null>(null)
  const [targetQuery, setTargetQuery] = useState('')
  const [newName, setNewName] = useState('')
  const [newPrefix, setNewPrefix] = useState<string | null>(null)
  const [newLetter, setNewLetter] = useState<string | null>(null)
  const [hideEmptied, setHideEmptied] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [done, setDone] = useState<MoveResult | null>(null)

  const move = useMutation({
    mutationFn: (input: MoveInput) => apiJson<MoveResult>('/api/products/move-customer', { method: 'POST', body: input }),
    onSuccess: (result) => {
      setDone(result)
      setConfirming(false)
      void client.invalidateQueries({ queryKey: ['products'] })
      void client.invalidateQueries({ queryKey: ['catalogs'] })
      void client.invalidateQueries({ queryKey: ['labels'] })
    },
    onError: () => setConfirming(false),
  })

  const groups = useMemo(() => {
    const byKey = new Map<string, Group>(sources.map((key) => [key, { key, label: labelOf(key), items: [] }]))
    for (const item of items) byKey.get(keyOf(item))?.items.push(item)
    return [...byKey.values()]
  }, [items, sources])

  const modeOf = (key: string): Mode => modes[key] ?? 'all'
  const wholeCompanies = groups.filter((group) => modeOf(group.key) === 'all').map((group) => group.key)
  const pickedIds = groups.filter((group) => modeOf(group.key) === 'pick').flatMap((group) => group.items.filter((item) => picked.has(item.id)).map((item) => item.id))
  const moving = groups.reduce((sum, group) => sum + (modeOf(group.key) === 'all' ? group.items.length : group.items.filter((item) => picked.has(item.id)).length), 0)

  const customers = catalogs.data?.customers ?? []
  const target = targetKind === 'existing' ? customers.find((customer) => customer.id === targetId) ?? null : null
  const prefix = newPrefix ?? suggestCodePrefix(newName)
  const letter = newLetter ?? customerLetter(newName)
  const targetName = targetKind === 'existing' ? (target?.name ?? '') : newName.trim()
  const canCreate = can('catalogs.manage')
  const ready = moving > 0 && (targetKind === 'existing' ? target !== null : canCreate && newName.trim() !== '' && prefix !== '')

  const fieldErrors = move.error instanceof ApiError ? move.error.fieldErrors : {}
  const generalError = move.error && !Object.keys(fieldErrors).length ? move.error.message : ''

  function writeSources(next: string[]) {
    const params = new URLSearchParams()
    for (const key of next) params.append('from', key)
    setSearch(params, { replace: true })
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

  function submit() {
    move.mutate({
      fromCustomers: wholeCompanies,
      ids: pickedIds,
      toCustomerId: targetKind === 'existing' ? targetId : null,
      newCustomer: targetKind === 'new' ? { name: newName.trim(), codePrefix: prefix, letter } : null,
      hideEmptied,
    })
  }

  function startOver() {
    setDone(null)
    setModes({})
    setPicked(new Set())
    setConfirming(false)
    move.reset()
    writeSources([])
  }

  if (done) {
    return (
      <section className="move-page">
        <div className="card move-done">
          <CheckCircle2 aria-hidden="true" />
          <h1 className="page-title">{t('move.done', { count: done.moved, name: done.customerName })}</h1>
          <p className="muted">{t('move.codesKept')}</p>
          {done.hidden.length > 0 && <p className="muted">{t('move.hiddenList', { names: done.hidden.join(', ') })}</p>}
          <div className="form-actions">
            <Link to={`/?customer=${encodeURIComponent(done.customerName)}`} className="button primary">
              {t('move.openTarget', { name: done.customerName })}
            </Link>
            <button type="button" className="button" onClick={startOver}>
              {t('move.again')}
            </button>
          </div>
        </div>
      </section>
    )
  }

  const needle = foldUpper(filter.trim())
  const matches = (item: LabelItem) =>
    !needle || foldUpper(`${item.mCode ?? ''} ${item.itemCode ?? ''} ${item.itemName ?? ''} ${item.discName ?? ''}`).includes(needle)
  const targetNeedle = foldUpper(targetQuery.trim())
  const targetChoices = customers
    .filter((customer) => customer.isActive || customer.id === targetId)
    .filter((customer) => !targetNeedle || foldUpper(customer.name).includes(targetNeedle))
    .slice(0, 30)

  return (
    <section className="move-page">
      <div>
        <h1 className="page-title">{t('move.title')}</h1>
        <p className="page-subtitle">{t('move.subtitle')}</p>
      </div>

      <div className="move-layout">
        <section className="card move-from" aria-label={t('move.from')}>
          <h2 className="card-title">{t('move.from')}</h2>
          {sources.length === 0 && <p className="muted">{t('move.fromEmpty')}</p>}
          {labels.isError && <p className="form-error">{labels.error.message}</p>}
          {groups.some((group) => modeOf(group.key) === 'pick') && (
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
                      <small className="muted">
                        {labels.isPending ? t('app.loading') : t('move.groupCount', { chosen: count, total: group.items.length })}
                      </small>
                    </span>
                    <button
                      type="button"
                      className="button ghost icon-button labels-remove"
                      onClick={() => writeSources(sources.filter((key) => key !== group.key))}
                      aria-label={t('move.removeSource', { name: group.label })}
                      title={t('move.removeSource', { name: group.label })}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </div>
                  <div className="segmented labels-mode" role="group" aria-label={t('move.modeFor', { name: group.label })}>
                    <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode(group.key, 'all')}>
                      {t('move.modeAll')}
                    </button>
                    <button type="button" aria-pressed={mode === 'pick'} onClick={() => setMode(group.key, 'pick')}>
                      {t('labels.modePick')}
                    </button>
                  </div>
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
          <AddSource added={new Set(sources)} onAdd={(key) => writeSources([...sources, key])} startOpen={sources.length === 0} />
        </section>

        <div className="move-arrow" aria-hidden="true">
          <ArrowRight />
        </div>

        <section className="card move-to" aria-label={t('move.to')}>
          <h2 className="card-title">{t('move.to')}</h2>
          <div className="segmented" role="group" aria-label={t('move.to')}>
            <button type="button" aria-pressed={targetKind === 'existing'} onClick={() => setTargetKind('existing')}>
              <Building2 aria-hidden="true" />
              {t('move.existing')}
            </button>
            <button type="button" aria-pressed={targetKind === 'new'} onClick={() => setTargetKind('new')}>
              <Plus aria-hidden="true" />
              {t('move.new')}
            </button>
          </div>

          {targetKind === 'existing' ? (
            <>
              <label className="search labels-filter">
                <Search aria-hidden="true" />
                <span className="visually-hidden">{t('labels.findCompany')}</span>
                <input type="search" value={targetQuery} placeholder={t('labels.findCompany')} onChange={(event) => setTargetQuery(event.target.value)} />
              </label>
              <ul className="move-targets" role="radiogroup" aria-label={t('move.existing')}>
                {targetChoices.map((customer) => (
                  <li key={customer.id}>
                    <label>
                      <input type="radio" name="move-target" checked={targetId === customer.id} onChange={() => setTargetId(customer.id)} />
                      <span>
                        <strong>{customer.name}</strong>
                        <small className="muted">
                          {customer.codePrefix}
                          {customer.letter ? ` · HỌC ${customer.letter}` : ''}
                        </small>
                      </span>
                    </label>
                  </li>
                ))}
                {targetChoices.length === 0 && <li className="muted small">{t('move.noCompany')}</li>}
              </ul>
              {fieldErrors.toCustomerId && <p className="field-error">{fieldErrors.toCustomerId[0]}</p>}
            </>
          ) : !canCreate ? (
            <p className="muted">{t('move.newNeedsRight')}</p>
          ) : (
            <div className="move-new">
              <div className={`field${fieldErrors['newCustomer.name'] ? ' invalid' : ''}`}>
                <label>
                  <span className="field-label">{t('move.newName')}</span>
                  <input value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={200} />
                </label>
                {fieldErrors['newCustomer.name'] && <span className="field-error">{fieldErrors['newCustomer.name'][0]}</span>}
              </div>
              <div className="move-new-codes">
                <div className={`field${fieldErrors['newCustomer.codePrefix'] ? ' invalid' : ''}`}>
                  <label>
                    <span className="field-label">{t('move.newPrefix')}</span>
                    <input
                      value={prefix}
                      onChange={(event) => setNewPrefix(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                    />
                  </label>
                  {fieldErrors['newCustomer.codePrefix'] ? (
                    <span className="field-error">{fieldErrors['newCustomer.codePrefix'][0]}</span>
                  ) : (
                    <span className="field-hint">{t('move.prefixHint')}</span>
                  )}
                </div>
                <div className="field">
                  <label>
                    <span className="field-label">{t('move.newLetter')}</span>
                    <input value={letter} onChange={(event) => setNewLetter(event.target.value.toUpperCase().slice(0, 2))} />
                  </label>
                </div>
              </div>
            </div>
          )}

          <label className="move-hide">
            <input type="checkbox" checked={hideEmptied} onChange={(event) => setHideEmptied(event.target.checked)} />
            <span>{t('move.hideEmptied')}</span>
          </label>
        </section>
      </div>

      <div className="card move-summary">
        <p>
          {ready
            ? t('move.summary', { count: moving, name: targetName })
            : moving === 0
              ? t('move.chooseItems')
              : t('move.chooseTarget')}
        </p>
        <p className="muted small">{t('move.codesKept')}</p>
        {generalError && (
          <p className="form-error" role="alert">
            {generalError}
          </p>
        )}
        {confirming ? (
          <div className="form-actions">
            <button type="button" className="button primary" onClick={submit} disabled={move.isPending}>
              {t('move.confirm', { count: moving, name: targetName })}
            </button>
            <button type="button" className="button ghost" onClick={() => setConfirming(false)} disabled={move.isPending}>
              {t('move.cancel')}
            </button>
          </div>
        ) : (
          <div className="form-actions">
            <button type="button" className="button primary" disabled={!ready} onClick={() => setConfirming(true)}>
              {t('move.go', { count: moving })}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

/** Search the companies to move from. */
function AddSource({ added, onAdd, startOpen }: { added: Set<string>; onAdd: (key: string) => void; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const [query, setQuery] = useState('')
  const q = useDebouncedValue(query.trim(), 250)
  const folders = useFolders(q, 'name')
  if (!open && !startOpen) {
    return (
      <button type="button" className="button labels-add-open" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t('move.addSource')}
      </button>
    )
  }
  return (
    <section className="labels-add" aria-label={t('move.addSource')}>
      <strong>{t('move.addSource')}</strong>
      <label className="search labels-filter">
        <Search aria-hidden="true" />
        <span className="visually-hidden">{t('labels.findCompany')}</span>
        <input type="search" value={query} placeholder={t('labels.findCompany')} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <ul className="labels-results">
        {(folders.data ?? []).slice(0, 12).map((folder) => {
          const key = folder.name ?? NO_CUSTOMER
          const name = labelOf(key)
          const isAdded = added.has(key)
          return (
            <li key={key}>
              <span>
                <strong>{name}</strong>
                <small className="muted">{t('move.itemCount', { count: folder.itemCount })}</small>
              </span>
              <button
                type="button"
                className="button"
                disabled={isAdded}
                onClick={() => onAdd(key)}
                aria-label={isAdded ? `${name}: ${t('labels.added')}` : t('labels.addNamed', { name })}
              >
                {isAdded ? t('labels.added') : t('labels.add')}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
