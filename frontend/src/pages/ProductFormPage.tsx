import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Check, ClipboardList, Plus } from 'lucide-react'
import { ApiError, apiJson } from '../api/client'
import { useCatalogs, useCreateProduct, useNextCodes, useProduct, useUpdateProduct, useUploadPhoto } from '../api/queries'
import type { Catalogs, Product, ProductInput } from '../api/types'
import { useAuth } from '../auth/auth'
import { OcrStatus } from '../components/OcrStatus'
import { PhoneCapturePanel } from '../components/PhoneCapturePanel'
import { PhotoSlot } from '../components/PhotoSlot'
import { formatPrice, parseAmount } from '../lib/format'
import { useDebouncedValue } from '../lib/hooks'
import { prepareImage, rotateImage, rotateSavedImage } from '../lib/image'
import { detectProductType } from '../lib/productType'
import { customerLetter, suggestCodePrefix } from '../lib/text'
import { matchCustomer } from '../ocr/fields'
import type { OrderReading } from '../ocr/readOrder'
import { useOrderReader } from '../ocr/useOrderReader'
import { t } from '../lib/i18n'

/** Form fields that reading the order sheet can fill. */
type OcrKey = 'customerName' | 'itemName' | 'productType' | 'discName' | 'sampleSavedDate'
type OcrMarks = Partial<Record<OcrKey, 'high' | 'low'>>

type FormState = {
  customerName: string
  codePrefix: string
  customerLetter: string
  letterEdited: boolean
  itemName: string
  mCode: string
  itemCode: string
  productType: string
  discName: string
  isSample: boolean
  region: string
  sampleSavedDate: string
  priceText: string
  priceCurrency: string
  internalItem: string
  request: string
  note: string
  approved: '' | 'yes' | 'no'
  sampleOrderRef: string
  oldRegion: string
  po: string
  productionOrderRef: string
  printedAtText: string
  soi: string
  maso: string
  denier: string
  quantity: string
}

const emptyForm: FormState = {
  customerName: '',
  codePrefix: '',
  customerLetter: '',
  letterEdited: false,
  itemName: '',
  mCode: '',
  itemCode: '',
  productType: '',
  discName: '',
  isSample: true,
  region: 'C',
  sampleSavedDate: '',
  priceText: '',
  priceCurrency: '',
  internalItem: '',
  request: '',
  note: '',
  approved: '',
  sampleOrderRef: '',
  oldRegion: '',
  po: '',
  productionOrderRef: '',
  printedAtText: '',
  soi: '',
  maso: '',
  denier: '',
  quantity: '',
}

function fromProduct(product: Product, catalogs: Catalogs): FormState {
  const currency = catalogs.currencies.find((item) => item.code === product.priceCurrency)
  return {
    ...emptyForm,
    customerName: product.customerName ?? '',
    customerLetter: product.customerLetter ?? '',
    letterEdited: true,
    itemName: product.itemName ?? '',
    mCode: product.mCode ?? '',
    itemCode: product.itemCode ?? '',
    productType: product.productType ?? '',
    discName: product.discName ?? '',
    isSample: product.status === 'Sample',
    region: product.region ?? '',
    sampleSavedDate: product.sampleSavedDate ?? '',
    priceText: product.priceAmount ? formatPrice(product.priceAmount, null, currency?.decimals ?? 0) : '',
    priceCurrency: product.priceCurrency ?? '',
    internalItem: product.internalItem ?? '',
    request: product.request ?? '',
    note: product.note ?? '',
    approved: product.approved === null ? '' : product.approved ? 'yes' : 'no',
    sampleOrderRef: product.sampleOrderRef ?? '',
    oldRegion: product.oldRegion ?? '',
    po: product.po ?? '',
    productionOrderRef: product.productionOrderRef ?? '',
    printedAtText: product.printedAtText ?? '',
    soi: product.soi ?? '',
    maso: product.maso ?? '',
    denier: product.denier ?? '',
    quantity: product.quantity === null ? '' : String(product.quantity),
  }
}

const text = (value: string): string | null => (value.trim() === '' ? null : value.trim())

export function ProductFormPage() {
  const { id } = useParams()
  const productId = id ? Number(id) : null
  const catalogs = useCatalogs()
  const product = useProduct(productId ?? 0, productId !== null)

  if (catalogs.isPending || (productId !== null && product.isPending)) {
    return <p className="page-status" role="status">{t('app.loading')}</p>
  }
  if (catalogs.isError) return <p className="form-error">{catalogs.error.message}</p>
  if (productId !== null && product.isError) return <p className="form-error">{product.error.message}</p>

  return (
    <ProductForm
      key={productId ?? 'new'}
      catalogs={catalogs.data}
      product={productId !== null ? (product.data ?? null) : null}
    />
  )
}

function ProductForm({ catalogs, product }: { catalogs: Catalogs; product: Product | null }) {
  const editing = product !== null
  const { isAdmin, can } = useAuth()
  const showPrice = can('prices.view')
  const navigate = useNavigate()
  const [form, setForm] = useState<FormState>(() => (product ? fromProduct(product, catalogs) : emptyForm))
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [orderPhoto, setOrderPhoto] = useState<Blob | null>(null)
  const [samplePhoto, setSamplePhoto] = useState<Blob | null>(null)
  const [saved, setSaved] = useState<{ product: Product; photoError: string } | null>(null)
  const [moreOpen, setMoreOpen] = useState(editing)

  const create = useCreateProduct()
  const update = useUpdateProduct(product?.id ?? 0)
  const upload = useUploadPhoto(product?.id ?? 0)
  const [uploadingKind, setUploadingKind] = useState<'order' | 'sample' | null>(null)
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({})

  const matchedCustomer = useMemo(() => {
    const name = form.customerName.trim().toLowerCase()
    return name ? (catalogs.customers.find((customer) => customer.name.toLowerCase() === name) ?? null) : null
  }, [catalogs.customers, form.customerName])
  const isNewCustomer = form.customerName.trim() !== '' && matchedCustomer === null
  const prefix = matchedCustomer?.codePrefix ?? form.codePrefix
  const currency = catalogs.currencies.find((item) => item.code === form.priceCurrency) ?? null

  const preview = useNextCodes(
    matchedCustomer?.id ?? null,
    useDebouncedValue(isNewCustomer ? prefix : ''),
    text(form.productType),
  )

  // ---- Reading the order sheet photo -------------------------------------------------
  const formRef = useRef(form)
  useEffect(() => {
    formRef.current = form
  })
  const [ocrMarks, setOcrMarks] = useState<OcrMarks>({})
  const [ocrUndo, setOcrUndo] = useState<Partial<FormState> | null>(null)
  /** Why the product type was chosen automatically (null once the person picks it). */
  const [typeReason, setTypeReason] = useState<string | null>(null)
  /** Values kept from the previous sample by "Nhập mẫu tiếp": a new reading may replace them. */
  const carried = useRef(new Set<keyof FormState>())
  const reader = useOrderReader(!editing, applyReading)

  function forget(key: keyof FormState) {
    carried.current.delete(key)
    // A changed value no longer has the error shown for it.
    setFieldErrors((errors) => {
      if (!(key in errors)) return errors
      const rest = { ...errors }
      delete rest[key]
      return rest
    })
    if (key in ocrMarks) {
      setOcrMarks((marks) => {
        const rest = { ...marks }
        delete rest[key as OcrKey]
        return rest
      })
    }
  }

  function applyReading(reading: Extract<OrderReading, { status: 'read' }>) {
    const current = formRef.current
    const free = (key: OcrKey) => !current[key].trim() || carried.current.has(key)
    let next: FormState = current
    const marks: OcrMarks = {}
    const undo: Partial<FormState> = {}
    const put = (key: OcrKey, value: string, certainty: 'high' | 'low', extra: Partial<FormState> = {}) => {
      if (!value || !free(key)) return
      for (const changed of [key, ...(Object.keys(extra) as (keyof FormState)[])]) {
        ;(undo as Record<string, unknown>)[changed] = current[changed]
      }
      next = { ...next, [key]: value, ...extra }
      marks[key] = certainty
      carried.current.delete(key)
    }

    const { customer, itemName, discName, date } = reading.fields
    if (customer) {
      const active = catalogs.customers.filter((entry) => entry.isActive)
      const match = matchCustomer(customer.value, active)
      // A name that is not in the list (or only roughly matches) always needs a look.
      const name = match ? match.customer.name : customer.value
      // An exact catalogue name is strong evidence on its own; a close one needs a sure reading.
      const certainty = match && (match.score >= 0.95 || (match.score >= 0.9 && customer.certainty === 'high')) ? 'high' : 'low'
      const updated = withCustomer(current, name)
      put('customerName', name, certainty, { codePrefix: updated.codePrefix, customerLetter: updated.customerLetter })
    }
    if (itemName) put('itemName', itemName.value, itemName.certainty)
    // The product type follows from the item name, else from the form (LENH SAMPLE is always woven).
    const detected = detectProductType(next.itemName, catalogs.productTypes)
    const fallback = reading.template.defaultProductType
      ? catalogs.productTypes.find((type) => type.isActive && type.name.toLowerCase() === reading.template.defaultProductType!.toLowerCase())
      : undefined
    const type = detected ?? fallback
    if (type && (free('productType') || typeReason) && next.productType !== type.name) {
      put('productType', type.name, detected && itemName?.certainty === 'low' ? 'low' : 'high')
      if (marks.productType) setTypeReason(detected ? t('form.typeFromItemName') : t('form.typeTemplateDefault', { title: reading.template.title }))
    }
    if (discName) put('discName', discName.value, discName.certainty)
    if (date) put('sampleSavedDate', date.value, date.certainty)

    if (Object.keys(marks).length === 0) return
    setForm((latest) => ({ ...latest, ...Object.fromEntries(Object.keys(undo).map((key) => [key, next[key as keyof FormState]])) }))
    setOcrMarks(marks)
    setOcrUndo(undo)
    setFieldErrors((errors) => Object.fromEntries(Object.entries(errors).filter(([key]) => !(key in marks))))
  }

  function undoReading() {
    if (ocrUndo) setForm((current) => ({ ...current, ...ocrUndo }))
    if (ocrUndo && 'productType' in ocrUndo) setTypeReason(null)
    setOcrMarks({})
    setOcrUndo(null)
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    forget(key)
    setForm((current) => ({ ...current, [key]: value }))
  }

  /** Typing an item name that mentions a type picks it, unless the person chose one. */
  function setItemName(value: string) {
    set('itemName', value)
    const type = detectProductType(value, catalogs.productTypes)
    if (type && (!form.productType || typeReason || carried.current.has('productType'))) {
      forget('productType')
      setForm((current) => ({ ...current, productType: type.name }))
      setTypeReason(t('form.typeFromItemName'))
    }
  }

  function withCustomer(current: FormState, name: string): FormState {
    const existing = catalogs.customers.find((customer) => customer.name.toLowerCase() === name.trim().toLowerCase())
    return {
      ...current,
      customerName: name,
      codePrefix: existing ? existing.codePrefix : suggestCodePrefix(name),
      customerLetter: current.letterEdited ? current.customerLetter : (existing?.letter || customerLetter(name)),
    }
  }

  function setCustomerName(name: string) {
    forget('customerName')
    setForm((current) => withCustomer(current, name))
  }

  function buildInput(): ProductInput | null {
    const errors: Record<string, string> = {}
    // Without the price permission the server keeps the stored price; nothing is sent.
    const priceAmount = showPrice && form.priceText.trim() ? parseAmount(form.priceText, currency?.decimals ?? 0) : null
    if (showPrice && form.priceText.trim() && priceAmount === null) errors.priceAmount = t('form.priceInvalid')
    if (priceAmount !== null && !form.priceCurrency) errors.priceCurrency = t('form.chooseCurrency')
    if (isNewCustomer && !/^[A-Z0-9]{1,6}$/.test(form.codePrefix)) errors.codePrefix = t('form.prefixInvalid')
    const quantity = form.quantity.trim() ? Number(form.quantity) : null
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) errors.quantity = t('form.quantityInvalid')
    if (!form.productType.trim()) errors.productType = t('form.typeRequired')
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return null

    return {
      customerId: matchedCustomer?.id ?? null,
      newCustomer: isNewCustomer ? { name: form.customerName.trim(), codePrefix: form.codePrefix } : null,
      customerLetter: text(form.customerLetter),
      itemName: text(form.itemName),
      mCode: text(form.mCode),
      itemCode: editing ? text(form.itemCode) : null,
      productType: text(form.productType),
      status: form.isSample ? 'Sample' : null,
      approved: form.approved === '' ? null : form.approved === 'yes',
      sampleOrderRef: text(form.sampleOrderRef),
      oldRegion: text(form.oldRegion),
      sampleSavedDate: text(form.sampleSavedDate),
      po: text(form.po),
      productionOrderRef: text(form.productionOrderRef),
      note: text(form.note),
      printedAtText: text(form.printedAtText),
      discName: text(form.discName),
      soi: text(form.soi),
      maso: text(form.maso),
      denier: text(form.denier),
      priceAmount,
      priceCurrency: priceAmount !== null ? form.priceCurrency : null,
      region: text(form.region),
      quantity,
      internalItem: text(form.internalItem),
      request: text(form.request),
    }
  }

  function showServerError(error: unknown) {
    if (error instanceof ApiError) {
      setFormError(error.message)
      const mapped: Record<string, string> = {}
      for (const [key, messages] of Object.entries(error.fieldErrors)) {
        mapped[key.charAt(0).toLowerCase() + key.slice(1)] = messages[0] ?? ''
      }
      if (error.code === 'duplicate_m_code') mapped.mCode = error.message
      setFieldErrors(mapped)
    } else {
      setFormError(t('form.noServer'))
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    const input = buildInput()
    if (!input) {
      setFormError(t('form.checkFields'))
      return
    }
    try {
      if (editing && product) {
        await update.mutateAsync({ ...input, version: product.version })
        navigate(can('products.view') ? `/products/${product.id}` : '/products/new')
        return
      }
      const created = await create.mutateAsync(input)
      const photoError = await uploadPendingPhotos(created.id)
      setSaved({ product: created, photoError })
      window.scrollTo({ top: 0 })
    } catch (error) {
      showServerError(error)
    }
  }

  async function uploadPendingPhotos(newId: number): Promise<string> {
    const failures: string[] = []
    for (const [kind, blob] of [['order', orderPhoto], ['sample', samplePhoto]] as const) {
      if (!blob) continue
      try {
        await uploadPhoto(newId, kind, blob)
      } catch (error) {
        failures.push(t('form.photoFailure', { photo: kind === 'order' ? t('photo.order') : t('photo.sample'), error: error instanceof Error ? error.message : t('form.errorShort') }))
      }
    }
    return failures.length ? `${failures.join(' ')} ${t('form.retakeInItem')}` : ''
  }

  async function handleEditPhoto(kind: 'order' | 'sample', file: File) {
    if (!product) return
    setUploadingKind(kind)
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    try {
      await upload.mutateAsync({ kind, file: await prepareImage(file) })
    } catch (error) {
      setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? error.message : t('detail.uploadFailed') }))
    } finally {
      setUploadingKind(null)
    }
  }

  /** A photo taken or chosen for one slot, here or on the paired phone. */
  function selectPhoto(kind: 'order' | 'sample', file: File) {
    if (editing) {
      void handleEditPhoto(kind, file)
    } else if (kind === 'order') {
      void prepareImage(file).then((photo) => {
        setOrderPhoto(photo)
        void reader.read(photo)
      })
    } else {
      void prepareImage(file).then(setSamplePhoto)
    }
  }

  async function handleRotate(kind: 'order' | 'sample', degrees: 90 | -90) {
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    if (editing) {
      const saved = product?.photos[kind]
      if (!saved) return
      setUploadingKind(kind)
      try {
        await upload.mutateAsync({ kind, file: await rotateSavedImage(saved.originalUrl, degrees) })
      } catch (error) {
        setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? `${t('photo.rotateFailed')}: ${error.message}` : t('photo.rotateFailed') }))
      } finally {
        setUploadingKind(null)
      }
      return
    }
    const pending = kind === 'order' ? orderPhoto : samplePhoto
    if (!pending) return
    setUploadingKind(kind)
    try {
      const turned = await rotateImage(pending, degrees)
      if (kind === 'order') {
        setOrderPhoto(turned)
        // A sideways order sheet reads badly; read it again upright (only empty fields are filled).
        void reader.read(turned)
      } else {
        setSamplePhoto(turned)
      }
    } catch {
      setPhotoErrors((current) => ({ ...current, [kind]: t('photo.rotateFailed') }))
    } finally {
      setUploadingKind(null)
    }
  }

  function startNext() {
    // Keep the values that usually repeat for the next sample of the same customer.
    setForm((current) => ({
      ...emptyForm,
      customerName: current.customerName,
      codePrefix: current.codePrefix,
      customerLetter: current.customerLetter,
      letterEdited: current.letterEdited,
      itemName: current.itemName,
      productType: current.productType,
      region: current.region,
      sampleSavedDate: current.sampleSavedDate,
    }))
    carried.current = new Set(['customerName', 'itemName', 'productType', 'sampleSavedDate'])
    setTypeReason(null)
    reader.reset()
    setOcrMarks({})
    setOcrUndo(null)
    setOrderPhoto(null)
    setSamplePhoto(null)
    setFieldErrors({})
    setFormError('')
    setSaved(null)
    window.scrollTo({ top: 0 })
  }

  if (saved) {
    return (
      <section className="saved-panel" role="status">
        <span className="saved-icon" aria-hidden="true">
          <Check />
        </span>
        <h1 className="page-title">{t('form.saved')}</h1>
        <dl className="saved-codes">
          <div>
            <dt>M.CODE</dt>
            <dd className="code">{saved.product.mCode}</dd>
          </div>
          <div>
            <dt>{t('col.itemCode')}</dt>
            <dd className="code">{saved.product.itemCode ?? '—'}</dd>
          </div>
        </dl>
        {saved.photoError && <p className="form-error">{saved.photoError}</p>}
        <div className="form-actions">
          <button type="button" className="button primary" onClick={startNext}>
            <Plus aria-hidden="true" />
            {t('form.addNext')}
          </button>
          {can('products.view') && (
            <Link to={`/products/${saved.product.id}`} className="button">
              {t('form.viewItem')}
            </Link>
          )}
        </div>
      </section>
    )
  }

  const busy = create.isPending || update.isPending
  const selectableItemNames = withCurrent(catalogs.itemNames.filter((item) => item.isActive).map((item) => item.name), form.itemName)
  const selectableTypes = withCurrent(catalogs.productTypes.filter((item) => item.isActive).map((item) => item.name), form.productType)
  const activeCurrencies = catalogs.currencies.filter((item) => item.isActive || item.code === form.priceCurrency)

  return (
    <form className="product-form" onSubmit={handleSubmit} noValidate>
      <div className="page-head">
        <div>
          <h1 className="page-title">{editing ? t('form.editTitle', { code: product.mCode ?? 'item' }) : t('form.newTitle')}</h1>
          <p className="page-subtitle">
            {editing
              ? t('form.editSubtitle')
              : t('form.newSubtitle')}
          </p>
        </div>
      </div>

      <div className="photo-pair">
        <PhotoSlot
          label={t('photo.order')}
          kind="order"
          hint={t('detail.orderHint')}
          photo={product?.photos.order ?? null}
          pending={editing ? null : orderPhoto}
          busy={uploadingKind === 'order'}
          error={photoErrors.order}
          onRotate={(degrees) => void handleRotate('order', degrees)}
          onSelect={(file) => selectPhoto('order', file)}
        />
        <PhotoSlot
          label={t('photo.sample')}
          hint={t('detail.sampleHint')}
          photo={product?.photos.sample ?? null}
          pending={editing ? null : samplePhoto}
          busy={uploadingKind === 'sample'}
          error={photoErrors.sample}
          onRotate={(degrees) => void handleRotate('sample', degrees)}
          onSelect={(file) => selectPhoto('sample', file)}
        />
      </div>

      <PhoneCapturePanel onPhoto={selectPhoto} />

      <OcrStatus
        state={reader.state}
        filled={Object.keys(ocrMarks).length}
        toCheck={Object.values(ocrMarks).filter((mark) => mark === 'low').length}
        onUndo={ocrUndo ? undoReading : undefined}
      />

      <section className="card">
        <h2 className="card-title">
          <ClipboardList aria-hidden="true" />
          {t('form.details')}
        </h2>
      <div className="form-grid">
        <Field label={t('form.customer')} error={fieldErrors.customerName ?? fieldErrors.newCustomer} wide ocr={ocrMarks.customerName}>
          <input
            list="customer-options"
            value={form.customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            placeholder={t('form.customerPlaceholder')}
            autoComplete="off"
          />
          <datalist id="customer-options">
            {catalogs.customers.filter((customer) => customer.isActive).map((customer) => (
              <option key={customer.id} value={customer.name} />
            ))}
          </datalist>
        </Field>

        {isNewCustomer && (
          <Field label={t('form.prefix')} error={fieldErrors.codePrefix} hint={t('form.prefixHint')}>
            <input
              value={form.codePrefix}
              onChange={(event) => set('codePrefix', event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              className="code"
            />
          </Field>
        )}

        <Field label={t('form.letter')} hint={t('form.letterHint')}>
          <input
            value={form.customerLetter}
            maxLength={2}
            className="letter"
            onChange={(event) => {
              set('customerLetter', event.target.value.toUpperCase())
              set('letterEdited', true)
            }}
          />
        </Field>

        <Field label={t('col.itemName')} error={fieldErrors.itemName} ocr={ocrMarks.itemName}>
          {/* Free text (the order sheet's item name) with the usual names as suggestions. */}
          <input
            list="item-name-options"
            value={form.itemName}
            onChange={(event) => setItemName(event.target.value)}
            placeholder={t('form.chooseOrType')}
            autoComplete="off"
          />
          <datalist id="item-name-options">
            {selectableItemNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>

        <Field
          label={t('col.productType')}
          required
          error={fieldErrors.productType}
          ocr={ocrMarks.productType ?? (typeReason ? 'high' : undefined)}
          ocrText={typeReason ?? undefined}
        >
          <select
            value={form.productType}
            onChange={(event) => {
              set('productType', event.target.value)
              setTypeReason(null)
            }}
          >
            <option value="">{t('form.choose')}</option>
            {selectableTypes.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label={t('col.mCode')}
          error={fieldErrors.mCode}
          hint={!editing && !form.mCode && preview.data ? t('form.mCodeWillBe', { code: preview.data.mCode }) : t('form.mCodeHint')}
        >
          <input value={form.mCode} onChange={(event) => set('mCode', event.target.value)} className="code" autoComplete="off" />
        </Field>

        <Field
          label={t('col.itemCode')}
          error={fieldErrors.itemCode}
          hint={editing ? undefined : t('form.itemCodeHint')}
        >
          {editing && isAdmin ? (
            <input value={form.itemCode} onChange={(event) => set('itemCode', event.target.value)} className="code" />
          ) : (
            <output className="code readonly">{editing ? form.itemCode || '—' : (preview.data?.itemCode ?? '—')}</output>
          )}
        </Field>

        <Field label={t('col.discName')} error={fieldErrors.discName} ocr={ocrMarks.discName}>
          <input value={form.discName} onChange={(event) => set('discName', event.target.value)} className="code" />
        </Field>

        <Field label={t('col.region')}>
          <select value={form.region} onChange={(event) => set('region', event.target.value)}>
            <option value="">—</option>
            {withCurrent(['A', 'B', 'C'], form.region).map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </select>
        </Field>

        <Field label={t('col.sampleSavedDate')} error={fieldErrors.sampleSavedDate} ocr={ocrMarks.sampleSavedDate}>
          <input type="date" value={form.sampleSavedDate} onChange={(event) => set('sampleSavedDate', event.target.value)} />
        </Field>

        <Field label={t('col.status')}>
          <label className="check toggle">
            <input type="checkbox" checked={form.isSample} onChange={(event) => set('isSample', event.target.checked)} />
            {t('form.sampleStatus')}
          </label>
        </Field>

        {showPrice && (
        <Field label={t('col.price')} error={fieldErrors.priceAmount ?? fieldErrors.priceCurrency} wide>
          <div className="price-input">
            <select
              aria-label={t('form.currency')}
              value={form.priceCurrency}
              onChange={(event) => set('priceCurrency', event.target.value)}
            >
              <option value="">{t('form.currency')}</option>
              {activeCurrencies.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code}
                </option>
              ))}
            </select>
            <input
              aria-label={t('form.amount')}
              inputMode="decimal"
              value={form.priceText}
              placeholder={currency?.decimals ? t('form.amountExampleDecimals') : t('form.amountExample')}
              onChange={(event) => set('priceText', event.target.value)}
            />
          </div>
        </Field>
        )}

        <Field label={t('col.internalItem')}>
          <input value={form.internalItem} onChange={(event) => set('internalItem', event.target.value)} />
        </Field>
        <Field label={t('col.request')}>
          <input value={form.request} onChange={(event) => set('request', event.target.value)} />
        </Field>
        <Field label={t('col.note')} wide>
          <textarea rows={2} value={form.note} onChange={(event) => set('note', event.target.value)} />
        </Field>
      </div>

      </section>

      <details className="card" open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
        <summary>{t('form.otherColumns')}</summary>
        <div className="form-grid">
          <Field label={t('col.approved')}>
            <select value={form.approved} onChange={(event) => set('approved', event.target.value as FormState['approved'])}>
              <option value="">{t('form.unknown')}</option>
              <option value="yes">{t('form.approvedYes')}</option>
              <option value="no">{t('form.approvedNo')}</option>
            </select>
          </Field>
          <Field label={t('col.sampleOrderRef')}>
            <input value={form.sampleOrderRef} onChange={(event) => set('sampleOrderRef', event.target.value)} />
          </Field>
          <Field label={t('col.productionOrderRef')}>
            <input value={form.productionOrderRef} onChange={(event) => set('productionOrderRef', event.target.value)} />
          </Field>
          <Field label={t('col.po')}>
            <input value={form.po} onChange={(event) => set('po', event.target.value)} />
          </Field>
          <Field label={t('col.oldRegion')}>
            <input value={form.oldRegion} onChange={(event) => set('oldRegion', event.target.value)} />
          </Field>
          <Field label={t('col.printedAtText')}>
            <input value={form.printedAtText} onChange={(event) => set('printedAtText', event.target.value)} />
          </Field>
          <Field label={t('col.soi')}>
            <input value={form.soi} onChange={(event) => set('soi', event.target.value)} />
          </Field>
          <Field label={t('col.maso')}>
            <input value={form.maso} onChange={(event) => set('maso', event.target.value)} />
          </Field>
          <Field label={t('col.denier')}>
            <input value={form.denier} onChange={(event) => set('denier', event.target.value)} />
          </Field>
          <Field label={t('col.quantity')} error={fieldErrors.quantity}>
            <input inputMode="numeric" value={form.quantity} onChange={(event) => set('quantity', event.target.value)} />
          </Field>
        </div>
      </details>

      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}

      <div className="form-actions sticky-actions">
        <button type="submit" className="button primary" disabled={busy}>
          <Check aria-hidden="true" />
          {busy ? t('form.saving') : editing ? t('form.saveChanges') : t('form.save')}
        </button>
        <Link to={editing && can('products.view') ? `/products/${product.id}` : '/'} className="button ghost">
          {t('form.cancel')}
        </Link>
      </div>
    </form>
  )
}

/** Options from the catalog plus the record's current value if it is no longer listed. */
function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [current, ...options] : options
}

function Field({
  label,
  hint,
  error,
  wide = false,
  ocr,
  ocrText,
  required = false,
  children,
}: {
  label: string
  hint?: string
  error?: string
  wide?: boolean
  /** Filled from the order sheet photo; "low" asks the person to check it. */
  ocr?: 'high' | 'low'
  /** Replaces the usual "read from the photo" note. */
  ocrText?: string
  required?: boolean
  children: ReactNode
}) {
  const ocrHint =
    ocr === 'low'
      ? t('form.checkReading', { text: ocrText ?? t('form.readFromPhoto') })
      : ocr === 'high'
        ? (ocrText ?? t('form.readFromPhoto'))
        : null
  return (
    <div className={`field${wide ? ' wide' : ''}${required ? ' required' : ''}${error ? ' invalid' : ''}${ocr ? ` ocr-${ocr}` : ''}`}>
      <label>
        <span className="field-label">{label}</span>
        {children}
      </label>
      {error ? (
        <span className="field-error">{error}</span>
      ) : ocrHint ? (
        <span className="field-hint ocr-hint">{ocrHint}</span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </div>
  )
}

function uploadPhoto(productId: number, kind: 'order' | 'sample', blob: Blob) {
  const form = new FormData()
  form.append('file', blob, `${kind}.jpg`)
  return apiJson(`/api/products/${productId}/photos/${kind}`, { method: 'POST', body: form })
}
