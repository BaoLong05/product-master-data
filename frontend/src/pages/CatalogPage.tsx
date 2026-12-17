import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type VisibilityState } from '@tanstack/react-table'
import { ArrowLeft, BookMarked, CircleAlert, Columns3, ImageOff, LayoutGrid, Library, Plus, Rows3, Search, SlidersHorizontal, Tags } from 'lucide-react'
import { NO_CUSTOMER, useCatalogs, useFolders, useProductList, type FolderSort, type ProductListParams } from '../api/queries'
import type { Product } from '../api/types'
import { FolderShelf } from '../components/FolderShelf'
import { Pagination } from '../components/Pagination'
import { ProductCell } from '../components/ProductCell'
import { ProductTile } from '../components/ProductTile'
import { defaultVisibleColumns, productColumns } from '../fields'
import { readStored, useDebouncedValue, useMediaQuery, writeStored } from '../lib/hooks'
import { useAuth } from '../auth/auth'
import { t } from '../lib/i18n'

/** Items and companies per page. */
const pageSize = 35
const visibilityKey = 'catalog.visibleColumns.v1'
const viewKey = 'catalog.view.v1'
type ViewMode = 'grid' | 'table'
/** "company": companies as books, opened to see their items; "all": every item in one list. */
const groupKey = 'catalog.group.v1'
type GroupMode = 'company' | 'all'
const folderSortKey = 'catalog.folderSort.v1'
const filterableColumns = productColumns.filter((column) => column.filterable)

function isViewMode(value: unknown): value is ViewMode {
  return value === 'grid' || value === 'table'
}

function isGroupMode(value: unknown): value is GroupMode {
  return value === 'company' || value === 'all'
}

function isFolderSort(value: unknown): value is FolderSort {
  return value === 'name' || value === 'count' || value === 'recent'
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** Reads list state from the URL so Back and shared links keep the same view. */
function useListParams(): [ProductListParams, (patch: Partial<ProductListParams>) => void] {
  const [search, setSearch] = useSearchParams()
  const params: ProductListParams = {
    q: search.get('q') ?? '',
    page: Math.max(1, Number(search.get('page')) || 1),
    pageSize,
    sort: search.get('sort') ?? 'enteredAt',
    dir: search.get('dir') === 'asc' ? 'asc' : 'desc',
    filters: Object.fromEntries(
      filterableColumns.map((column) => [column.key, search.get(`f.${column.key}`) ?? '']).filter(([, value]) => value),
    ),
    duplicates: search.get('duplicates') === '1',
    noPhoto: search.get('noPhoto') === '1',
    customer: search.has('customer') ? search.get('customer') || NO_CUSTOMER : null,
  }

  function update(patch: Partial<ProductListParams>) {
    const next = { ...params, page: 1, ...patch }
    const out = new URLSearchParams()
    if (next.q) out.set('q', next.q)
    if (next.page > 1) out.set('page', String(next.page))
    if (next.sort !== 'enteredAt' || next.dir !== 'desc') {
      out.set('sort', next.sort)
      out.set('dir', next.dir)
    }
    for (const [key, value] of Object.entries(next.filters)) if (value) out.set(`f.${key}`, value)
    if (next.duplicates) out.set('duplicates', '1')
    if (next.noPhoto) out.set('noPhoto', '1')
    if (next.customer !== null) out.set('customer', next.customer)
    // Opening or leaving a company is a step Back should undo; other changes replace the entry.
    setSearch(out, { replace: next.customer === params.customer })
  }

  return [params, update]
}

export function CatalogPage() {
  const { can } = useAuth()
  const [params, update] = useListParams()
  const [searchDraft, setSearchDraft] = useState(params.q)
  const debouncedSearch = useDebouncedValue(searchDraft)
  const applySearch = useEffectEvent((q: string) => {
    if (q !== params.q) update({ q })
  })
  // Apply the typed search once the person pauses typing.
  useEffect(() => applySearch(debouncedSearch), [debouncedSearch])

  const [filtersOpen, setFiltersOpen] = useState(Object.keys(params.filters).length > 0)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const [visible, setVisible] = useState<string[]>(() => readStored(visibilityKey, defaultVisibleColumns, isStringArray))
  const narrow = useMediaQuery('(max-width: 760px)')
  const [viewChoice, setViewChoice] = useState<ViewMode>(() => readStored(viewKey, 'grid', isViewMode))
  const view: ViewMode = narrow ? 'grid' : viewChoice
  function chooseView(next: ViewMode) {
    setViewChoice(next)
    writeStored(viewKey, next)
  }
  const navigate = useNavigate()
  const [groupChoice, setGroupChoice] = useState<GroupMode>(() => readStored(groupKey, 'company', isGroupMode))
  const [folderSort, setFolderSort] = useState<FolderSort>(() => readStored(folderSortKey, 'name', isFolderSort))
  /** The shelf of companies shows when grouping by company and no company is open. */
  const onShelf = groupChoice === 'company' && params.customer === null
  const top = useRef<HTMLDivElement>(null)
  function goToPage(page: number) {
    update({ page })
    top.current?.scrollIntoView?.({ block: 'start' })
  }
  function chooseGroup(next: GroupMode) {
    setGroupChoice(next)
    writeStored(groupKey, next)
    setSearchDraft('')
    update({ q: '', customer: null })
  }
  const folders = useFolders(onShelf ? params.q : '', folderSort)
  const companyTitle = params.customer === NO_CUSTOMER ? t('shelf.noCustomer') : params.customer

  // Prices are hidden without the permission, so they cannot be sorted on either.
  const list = useProductList(params.sort === 'price' && !can('prices.view') ? { ...params, sort: 'enteredAt' } : params, !onShelf)
  const catalogs = useCatalogs()
  const currencies = useMemo(() => catalogs.data?.currencies ?? [], [catalogs.data])

  function setColumnVisible(key: string, show: boolean) {
    const next = show ? [...visible, key] : visible.filter((item) => item !== key)
    setVisible(next)
    writeStored(visibilityKey, next)
  }

  const columns = useMemo<ColumnDef<Product>[]>(
    () =>
      productColumns.map((column) => ({
        id: column.key,
        header: column.label,
        size: column.width,
        cell: ({ row }) => <ProductCell product={row.original} column={column} currencies={currencies} />,
      })),
    [currencies],
  )
  const columnVisibility = useMemo<VisibilityState>(
    () => Object.fromEntries(productColumns.map((column) => [column.key, visible.includes(column.key)])),
    [visible],
  )
  const table = useReactTable({
    data: list.data?.items ?? [],
    columns,
    state: { columnVisibility },
    getCoreRowModel: getCoreRowModel(),
    manualSorting: true,
    manualPagination: true,
  })

  function toggleSort(key: string) {
    if (params.sort === key) update({ dir: params.dir === 'asc' ? 'desc' : 'asc' })
    else update({ sort: key, dir: 'asc' })
  }

  const columnFilterCount = Object.keys(params.filters).length
  const activeFilterCount = columnFilterCount + (params.duplicates ? 1 : 0) + (params.noPhoto ? 1 : 0)

  return (
    <section className="catalog">
      <div className="page-head" ref={top}>
        <div>
          {companyTitle !== null ? (
            <>
              <Link to="/" className="back-link" onClick={() => setSearchDraft('')}>
                <ArrowLeft aria-hidden="true" />
                {t('catalog.allCompanies')}
              </Link>
              <h1 className="page-title">{companyTitle}</h1>
            </>
          ) : (
            <h1 className="page-title">{t('catalog.title')}</h1>
          )}
          <p className="page-subtitle">
            {onShelf
              ? folders.data
                ? t('catalog.shelfCount', {
                    companies: folders.data.length.toLocaleString('vi-VN'),
                    items: folders.data.reduce((sum, folder) => sum + folder.itemCount, 0).toLocaleString('vi-VN'),
                  })
                : t('app.loading')
              : list.data
                ? t('catalog.itemCount', { items: list.data.total.toLocaleString('vi-VN') })
                : t('app.loading')}
          </p>
        </div>
        {can('products.create') && (
          <Link to="/products/new" className="button primary">
            <Plus aria-hidden="true" />
            {t('nav.newSample')}
          </Link>
        )}
      </div>

      <div className="toolbar">
        <label className="search">
          <Search aria-hidden="true" />
          <span className="visually-hidden">{t('nav.search')}</span>
          <input
            type="search"
            placeholder={onShelf ? t('catalog.searchCompanies') : t('catalog.searchItems')}
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
          />
        </label>
        <div className="toolbar-actions">
          {params.customer === null && (
            <div className="segmented" role="group" aria-label={t('catalog.grouping')}>
              <button type="button" aria-pressed={groupChoice === 'company'} onClick={() => chooseGroup('company')}>
                <Library aria-hidden="true" />
                {t('catalog.byCompany')}
              </button>
              <button type="button" aria-pressed={groupChoice === 'all'} onClick={() => chooseGroup('all')}>
                <BookMarked aria-hidden="true" />
                {t('catalog.allSamples')}
              </button>
            </div>
          )}
          {onShelf && (
            <label className="inline-select">
              <span className="visually-hidden">{t('catalog.sortCompanies')}</span>
              <select
                value={folderSort}
                onChange={(event) => {
                  const next = event.target.value as FolderSort
                  setFolderSort(next)
                  writeStored(folderSortKey, next)
                  update({})
                }}
              >
                <option value="name">{t('catalog.sortName')}</option>
                <option value="count">{t('catalog.sortCount')}</option>
                <option value="recent">{t('catalog.sortRecent')}</option>
              </select>
            </label>
          )}
          {params.customer !== null && (
            <Link to={`/print/labels?customer=${encodeURIComponent(params.customer)}`} className="button">
              <Tags aria-hidden="true" />
              {t('labels.printCompany')}
            </Link>
          )}
          {!onShelf && (
          <button type="button" className="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
            <SlidersHorizontal aria-hidden="true" />
            {t('catalog.filters')}{columnFilterCount > 0 ? ` (${columnFilterCount})` : ''}
          </button>
          )}
          {!onShelf && view === 'table' && (
            <button type="button" className="button" aria-expanded={columnsOpen} onClick={() => setColumnsOpen(!columnsOpen)}>
              <Columns3 aria-hidden="true" />
              {t('catalog.columns')}
            </button>
          )}
          {!narrow && !onShelf && (
            <div className="segmented" role="group" aria-label={t('catalog.view')}>
              <button type="button" aria-pressed={view === 'grid'} onClick={() => chooseView('grid')}>
                <LayoutGrid aria-hidden="true" />
                {t('catalog.grid')}
              </button>
              <button type="button" aria-pressed={view === 'table'} onClick={() => chooseView('table')}>
                <Rows3 aria-hidden="true" />
                {t('catalog.table')}
              </button>
            </div>
          )}
        </div>
      </div>

      {onShelf ? (
        <FolderShelfSection folders={folders} page={params.page} onPage={goToPage} />
      ) : (
      <>
      <div className="pills" role="group" aria-label={t('catalog.quickFilters')}>
        <button
          type="button"
          className="pill"
          aria-pressed={!params.duplicates && !params.noPhoto}
          onClick={() => update({ duplicates: false, noPhoto: false })}
        >
          {t('catalog.all')}
        </button>
        <button type="button" className="pill" aria-pressed={params.duplicates} onClick={() => update({ duplicates: !params.duplicates })}>
          <CircleAlert aria-hidden="true" />
          {t('catalog.duplicates')}
        </button>
        <button type="button" className="pill" aria-pressed={params.noPhoto} onClick={() => update({ noPhoto: !params.noPhoto })}>
          <ImageOff aria-hidden="true" />
          {t('catalog.noPhoto')}
        </button>
      </div>

      {filtersOpen && (
        <FilterPanel
          params={params}
          onApply={(filters) => update({ filters })}
        />
      )}

      {columnsOpen && view === 'table' && (
        <fieldset className="panel column-picker">
          <legend>{t('catalog.showColumns')}</legend>
          {productColumns.map((column) => (
            <label key={column.key} className="check">
              <input
                type="checkbox"
                checked={visible.includes(column.key)}
                onChange={(event) => setColumnVisible(column.key, event.target.checked)}
              />
              {column.label}
            </label>
          ))}
          <button
            type="button"
            className="button ghost"
            onClick={() => {
              setVisible(defaultVisibleColumns)
              writeStored(visibilityKey, defaultVisibleColumns)
            }}
          >
            {t('catalog.defaultColumns')}
          </button>
        </fieldset>
      )}

      {list.isError && (
        <p className="form-error" role="alert">
          {list.error.message}
        </p>
      )}

      {list.data && list.data.items.length === 0 && (
        <div className="empty">
          <Search aria-hidden="true" width={28} height={28} />
          <p>{t('catalog.noMatch')}</p>
          {activeFilterCount + (params.q ? 1 : 0) > 0 ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                setSearchDraft('')
                update({ q: '', filters: {}, duplicates: false, noPhoto: false })
              }}
            >
              {t('catalog.clearSearch')}
            </button>
          ) : can('products.create') ? (
            <Link to="/products/new" className="button primary">
              <Plus aria-hidden="true" />
              {t('catalog.firstSample')}
            </Link>
          ) : null}
        </div>
      )}

      {list.data && list.data.items.length > 0 && view === 'grid' && (
        <ul className="product-grid" aria-busy={list.isFetching}>
          {list.data.items.map((product) => (
            <li key={product.id}>
              <ProductTile product={product} />
            </li>
          ))}
        </ul>
      )}

      {list.data && list.data.items.length > 0 && view === 'table' && (
        <div className="table-wrap" aria-busy={list.isFetching}>
          <table className="data-table">
            <thead>
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const column = productColumns.find((item) => item.key === header.id)!
                    const sorted = params.sort === column.key ? params.dir : null
                    return (
                      <th
                        key={header.id}
                        style={{ width: column.width, minWidth: column.width }}
                        aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                      >
                        {column.sortable && (column.kind !== 'price' || can('prices.view')) ? (
                          <button type="button" className="sort-button" onClick={() => toggleSort(column.key)}>
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <span aria-hidden="true" className="sort-mark">
                              {sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : ''}
                            </span>
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className="clickable"
                  onClick={() => navigate(`/products/${row.original.id}`)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') navigate(`/products/${row.original.id}`)
                  }}
                  tabIndex={0}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {list.data && list.data.total > 0 && (
        <Pagination page={params.page} pageSize={pageSize} total={list.data.total} onPage={goToPage} />
      )}
      {list.isPending && (
        <p className="page-status" role="status">
          {t('catalog.loading')}
        </p>
      )}
      </>
      )}
    </section>
  )
}

function FolderShelfSection({ folders, page, onPage }: { folders: ReturnType<typeof useFolders>; page: number; onPage: (page: number) => void }) {
  if (folders.isPending) return <p className="page-status">{t('app.loading')}</p>
  if (folders.isError) return <p className="form-error">{folders.error.message}</p>
  if (folders.data.length === 0) return <p className="page-status">{t('catalog.noCompanies')}</p>
  const pages = Math.max(1, Math.ceil(folders.data.length / pageSize))
  const shown = Math.min(page, pages)
  return (
    <>
      <FolderShelf folders={folders.data.slice((shown - 1) * pageSize, shown * pageSize)} />
      {folders.data.length > pageSize && (
        <Pagination page={shown} pageSize={pageSize} total={folders.data.length} onPage={onPage} unit="companies" />
      )}
    </>
  )
}

function FilterPanel({
  params,
  onApply,
}: {
  params: ProductListParams
  onApply: (filters: Record<string, string>) => void
}) {
  const [draft, setDraft] = useState<Record<string, string>>(params.filters)

  return (
    <form
      className="panel filter-panel"
      onSubmit={(event) => {
        event.preventDefault()
        onApply(Object.fromEntries(Object.entries(draft).filter(([, value]) => value.trim())))
      }}
    >
      <div className="filter-grid">
        {filterableColumns.map((column) => (
          <label key={column.key} className="field compact">
            <span>{column.label}</span>
            <input
              value={draft[column.key] ?? ''}
              onChange={(event) => setDraft({ ...draft, [column.key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="form-actions">
        <button type="submit" className="button primary">
          {t('catalog.apply')}
        </button>
        <button
          type="button"
          className="button ghost"
          onClick={() => {
            setDraft({})
            onApply({})
          }}
        >
          {t('catalog.clearFilters')}
        </button>
      </div>
    </form>
  )
}
