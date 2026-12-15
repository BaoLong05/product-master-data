import { useState, type FormEvent } from 'react'
import type { UseMutationResult } from '@tanstack/react-query'
import { useCatalogs, useSaveCurrency, useSaveCustomer, useSaveItemName, useSaveProductType } from '../../api/queries'
import { t } from '../../lib/i18n'

type FieldSpec = {
  key: string
  label: string
  type: 'text' | 'number' | 'checkbox'
  /** Transform typed text, e.g. upper-case codes. */
  normalize?: (value: string) => string
  /** Cannot change after creation (e.g. a currency code). */
  createOnly?: boolean
  width?: string
}

type Row = Record<string, string | number | boolean> & { id?: number; code?: string }

const upperCode = (max: number) => (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, max)

export function SettingsPage() {
  const catalogs = useCatalogs()
  const saveCustomer = useSaveCustomer()
  const saveType = useSaveProductType()
  const saveItemName = useSaveItemName()
  const saveCurrency = useSaveCurrency()

  if (catalogs.isPending) return <p className="page-status">{t('app.loading')}</p>
  if (catalogs.isError) return <p className="form-error">{catalogs.error.message}</p>

  return (
    <section className="settings">
      <h1 className="page-title">{t('admin.settings')}</h1>
      <p className="muted">
        {t('settings.intro')}
      </p>

      <CatalogEditor
        title={t('settings.currencies')}
        description={t('settings.currenciesHelp')}
        rows={catalogs.data.currencies as unknown as Row[]}
        idKey="code"
        fields={[
          { key: 'code', label: t('settings.code3'), type: 'text', normalize: (v) => v.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3), createOnly: true, width: '7rem' },
          { key: 'name', label: t('settings.name'), type: 'text' },
          { key: 'decimals', label: t('settings.decimals'), type: 'number', width: '5rem' },
          { key: 'sortOrder', label: t('settings.order'), type: 'number', width: '5rem' },
          { key: 'isActive', label: t('settings.inUse'), type: 'checkbox' },
        ]}
        blank={{ code: '', name: '', decimals: 0, sortOrder: 0, isActive: true }}
        mutation={saveCurrency as SaveMutation}
      />

      <CatalogEditor
        title={t('col.productType')}
        description={t('settings.productTypesHelp')}
        rows={catalogs.data.productTypes as unknown as Row[]}
        idKey="id"
        fields={[
          { key: 'name', label: t('settings.name'), type: 'text' },
          { key: 'typeCode', label: t('settings.typeCode'), type: 'text', normalize: upperCode(8), width: '7rem' },
          { key: 'sortOrder', label: t('settings.order'), type: 'number', width: '5rem' },
          { key: 'isActive', label: t('settings.inUse'), type: 'checkbox' },
        ]}
        blank={{ name: '', typeCode: '', sortOrder: 0, isActive: true }}
        mutation={saveType as SaveMutation}
      />

      <CatalogEditor
        title={t('col.itemName')}
        rows={catalogs.data.itemNames as unknown as Row[]}
        idKey="id"
        fields={[
          { key: 'name', label: t('settings.name'), type: 'text' },
          { key: 'sortOrder', label: t('settings.order'), type: 'number', width: '5rem' },
          { key: 'isActive', label: t('settings.inUse'), type: 'checkbox' },
        ]}
        blank={{ name: '', sortOrder: 0, isActive: true }}
        mutation={saveItemName as SaveMutation}
      />

      <CatalogEditor
        title={t('settings.customers')}
        description={t('settings.customersHelp')}
        rows={catalogs.data.customers as unknown as Row[]}
        idKey="id"
        searchable
        fields={[
          { key: 'name', label: t('settings.name'), type: 'text' },
          { key: 'codePrefix', label: t('settings.prefix'), type: 'text', normalize: upperCode(6), width: '6rem' },
          { key: 'letter', label: t('form.letter'), type: 'text', normalize: (v) => v.toUpperCase().slice(0, 2), width: '4rem' },
          { key: 'isActive', label: t('settings.inUse'), type: 'checkbox' },
        ]}
        blank={{ name: '', codePrefix: '', letter: '', isActive: true }}
        mutation={saveCustomer as SaveMutation}
      />
    </section>
  )
}

type SaveMutation = UseMutationResult<unknown, Error, { id: number | string | null; input: Row }>

function CatalogEditor({
  title,
  description,
  rows,
  idKey,
  fields,
  blank,
  mutation,
  searchable = false,
}: {
  title: string
  description?: string
  rows: Row[]
  idKey: 'id' | 'code'
  fields: FieldSpec[]
  blank: Row
  mutation: SaveMutation
  searchable?: boolean
}) {
  const [editing, setEditing] = useState<{ id: number | string | null; values: Row } | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')

  const shown = filter
    ? rows.filter((row) => String(row.name ?? '').toLowerCase().includes(filter.trim().toLowerCase()))
    : rows
  const limited = searchable && !filter ? shown.slice(0, 50) : shown

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing) return
    setError('')
    try {
      await mutation.mutateAsync({ id: editing.id, input: editing.values })
      setEditing(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('users.saveFailed'))
    }
  }

  function setValue(field: FieldSpec, raw: string | boolean) {
    if (!editing) return
    let value: string | number | boolean = raw
    if (field.type === 'number') value = Number(raw) || 0
    else if (typeof raw === 'string' && field.normalize) value = field.normalize(raw)
    setEditing({ ...editing, values: { ...editing.values, [field.key]: value } })
  }

  return (
    <section className="panel catalog-editor">
      <div className="catalog-editor-head">
        <div>
          <h2>{title}</h2>
          {description && <p className="muted small">{description}</p>}
        </div>
        <button type="button" className="button" onClick={() => setEditing({ id: null, values: { ...blank } })}>
          {t('settings.add')}
        </button>
      </div>

      {searchable && (
        <label className="field compact">
          <span className="visually-hidden">{t('settings.searchIn', { list: title.toLowerCase() })}</span>
          <input type="search" placeholder={t('settings.searchInPlaceholder', { list: title.toLowerCase() })} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
      )}

      {editing && (
        <form className="inline-form" onSubmit={handleSubmit}>
          {fields.map((field) => (
            <label key={field.key} className={field.type === 'checkbox' ? 'check' : 'field compact'} style={{ width: field.width }}>
              {field.type === 'checkbox' ? (
                <>
                  <input
                    type="checkbox"
                    checked={Boolean(editing.values[field.key])}
                    onChange={(event) => setValue(field, event.target.checked)}
                  />
                  {field.label}
                </>
              ) : (
                <>
                  <span>{field.label}</span>
                  <input
                    type={field.type}
                    value={String(editing.values[field.key] ?? '')}
                    disabled={field.createOnly && editing.id !== null}
                    onChange={(event) => setValue(field, event.target.value)}
                    required={field.type === 'text' && field.key !== 'letter'}
                  />
                </>
              )}
            </label>
          ))}
          <button type="submit" className="button primary" disabled={mutation.isPending}>
            {t('users.save')}
          </button>
          <button type="button" className="button ghost" onClick={() => setEditing(null)}>
            {t('form.cancel')}
          </button>
          {error && <p className="form-error wide">{error}</p>}
        </form>
      )}

      <table className="data-table compact">
        <thead>
          <tr>
            {fields.map((field) => (
              <th key={field.key}>{field.label}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {limited.map((row) => (
            <tr key={String(row[idKey])} className={row.isActive === false ? 'inactive' : undefined}>
              {fields.map((field) => (
                <td key={field.key} className={field.key === 'code' || field.key === 'typeCode' || field.key === 'codePrefix' ? 'code' : undefined}>
                  {field.type === 'checkbox' ? (row[field.key] ? t('settings.yes') : t('settings.hidden')) : String(row[field.key] ?? '')}
                </td>
              ))}
              <td>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => setEditing({ id: row[idKey] as number | string, values: { ...row } })}
                >
                  {t('settings.edit')}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {searchable && !filter && shown.length > limited.length && (
        <p className="muted small">{t('settings.showingFirst', { count: shown.length })}</p>
      )}
    </section>
  )
}
