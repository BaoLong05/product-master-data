import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Check, ClipboardList, Plus } from 'lucide-react'
import { ApiError, apiJson } from '../api/client'
import { useCatalogs, useCreateProduct, useNextCodes, useProduct, useUpdateProduct, useUploadPhoto } from '../api/queries'
import type { Catalogs, Product, ProductInput } from '../api/types'
import { useAuth } from '../auth/auth'
import { OcrStatus } from '../components/OcrStatus'
import { PhotoSlot } from '../components/PhotoSlot'
import { formatPrice, parseAmount } from '../lib/format'
import { useDebouncedValue } from '../lib/hooks'
import { prepareImage } from '../lib/image'
import { detectProductType } from '../lib/productType'
import { customerLetter, suggestCodePrefix } from '../lib/text'
import { matchCustomer } from '../ocr/fields'
import type { OrderReading } from '../ocr/readOrder'
import { useOrderReader } from '../ocr/useOrderReader'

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
    return <p className="page-status" role="status">Đang tải…</p>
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
      if (marks.productType) setTypeReason(detected ? 'Tự chọn theo Item Name.' : `Mặc định của mẫu ${reading.template.title}.`)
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
      setTypeReason('Tự chọn theo Item Name.')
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
    if (showPrice && form.priceText.trim() && priceAmount === null) errors.priceAmount = 'Số tiền không hợp lệ (tối đa 4 số lẻ).'
    if (priceAmount !== null && !form.priceCurrency) errors.priceCurrency = 'Chọn loại tiền.'
    if (isNewCustomer && !/^[A-Z0-9]{1,6}$/.test(form.codePrefix)) errors.codePrefix = 'Tiền tố gồm 1–6 chữ in hoa hoặc số.'
    const quantity = form.quantity.trim() ? Number(form.quantity) : null
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) errors.quantity = 'Số lượng là số nguyên ≥ 0.'
    if (!form.productType.trim()) errors.productType = 'Chọn Product Type: không tự nhận ra được từ Item Name.'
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
      setFormError('Không kết nối được máy chủ. Thử lại.')
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError('')
    const input = buildInput()
    if (!input) {
      setFormError('Kiểm tra lại các ô được đánh dấu.')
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
        failures.push(`${kind === 'order' ? 'Ảnh lệnh' : 'Ảnh mẫu'}: ${error instanceof Error ? error.message : 'lỗi'}`)
      }
    }
    return failures.length ? `${failures.join(' ')} Mở item để chụp lại.` : ''
  }

  async function handleEditPhoto(kind: 'order' | 'sample', file: File) {
    if (!product) return
    setUploadingKind(kind)
    setPhotoErrors((current) => ({ ...current, [kind]: '' }))
    try {
      await upload.mutateAsync({ kind, file: await prepareImage(file) })
    } catch (error) {
      setPhotoErrors((current) => ({ ...current, [kind]: error instanceof Error ? error.message : 'Lỗi tải ảnh.' }))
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
        <h1 className="page-title">Đã lưu mẫu</h1>
        <dl className="saved-codes">
          <div>
            <dt>M.CODE</dt>
            <dd className="code">{saved.product.mCode}</dd>
          </div>
          <div>
            <dt>Item Code</dt>
            <dd className="code">{saved.product.itemCode ?? '—'}</dd>
          </div>
        </dl>
        {saved.photoError && <p className="form-error">{saved.photoError}</p>}
        <div className="form-actions">
          <button type="button" className="button primary" onClick={startNext}>
            <Plus aria-hidden="true" />
            Nhập mẫu tiếp
          </button>
          {can('products.view') && (
            <Link to={`/products/${saved.product.id}`} className="button">
              Xem item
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
          <h1 className="page-title">{editing ? `Sửa ${product.mCode ?? 'item'}` : 'Nhập mẫu mới'}</h1>
          <p className="page-subtitle">
            {editing
              ? 'Ảnh được lưu ngay khi chụp.'
              : 'Chỉ Product Type là bắt buộc. Để trống M.CODE để hệ thống tự cấp mã.'}
          </p>
        </div>
      </div>

      <div className="photo-pair">
        <PhotoSlot
          label="Ảnh lệnh"
          hint="Chụp rõ cả tờ lệnh"
          photo={product?.photos.order ?? null}
          pending={editing ? null : orderPhoto}
          busy={uploadingKind === 'order'}
          error={photoErrors.order}
          onSelect={(file) =>
            editing
              ? void handleEditPhoto('order', file)
              : void prepareImage(file).then((photo) => {
                  setOrderPhoto(photo)
                  void reader.read(photo)
                })
          }
        />
        <PhotoSlot
          label="Ảnh mẫu"
          hint="Chụp con mẫu ghim trên lệnh"
          photo={product?.photos.sample ?? null}
          pending={editing ? null : samplePhoto}
          busy={uploadingKind === 'sample'}
          error={photoErrors.sample}
          onSelect={(file) => (editing ? void handleEditPhoto('sample', file) : void prepareImage(file).then(setSamplePhoto))}
        />
      </div>

      <OcrStatus
        state={reader.state}
        filled={Object.keys(ocrMarks).length}
        toCheck={Object.values(ocrMarks).filter((mark) => mark === 'low').length}
        onUndo={ocrUndo ? undoReading : undefined}
      />

      <section className="card">
        <h2 className="card-title">
          <ClipboardList aria-hidden="true" />
          Thông tin mẫu
        </h2>
      <div className="form-grid">
        <Field label="Customer" error={fieldErrors.customerName ?? fieldErrors.newCustomer} wide ocr={ocrMarks.customerName}>
          <input
            list="customer-options"
            value={form.customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            placeholder="Gõ để tìm hoặc nhập khách mới"
            autoComplete="off"
          />
          <datalist id="customer-options">
            {catalogs.customers.filter((customer) => customer.isActive).map((customer) => (
              <option key={customer.id} value={customer.name} />
            ))}
          </datalist>
        </Field>

        {isNewCustomer && (
          <Field label="Tiền tố mã (khách mới)" error={fieldErrors.codePrefix} hint="Dùng cho M.CODE và Item Code.">
            <input
              value={form.codePrefix}
              onChange={(event) => set('codePrefix', event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              className="code"
            />
          </Field>
        )}

        <Field label="Học" hint="Chữ cái đầu tên công ty, tự động.">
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

        <Field label="Item Name" error={fieldErrors.itemName} ocr={ocrMarks.itemName}>
          {/* Free text (the order sheet's item name) with the usual names as suggestions. */}
          <input
            list="item-name-options"
            value={form.itemName}
            onChange={(event) => setItemName(event.target.value)}
            placeholder="Chọn hoặc gõ"
            autoComplete="off"
          />
          <datalist id="item-name-options">
            {selectableItemNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </Field>

        <Field
          label="Product Type"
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
            <option value="">— Chọn —</option>
            {selectableTypes.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="M.CODE"
          error={fieldErrors.mCode}
          hint={!editing && !form.mCode && preview.data ? `Để trống sẽ cấp: ${preview.data.mCode}` : 'Code của khách hàng, không được trùng.'}
        >
          <input value={form.mCode} onChange={(event) => set('mCode', event.target.value)} className="code" autoComplete="off" />
        </Field>

        <Field
          label="Item Code"
          error={fieldErrors.itemCode}
          hint={editing ? undefined : 'Tự động theo khách hàng và Product Type.'}
        >
          {editing && isAdmin ? (
            <input value={form.itemCode} onChange={(event) => set('itemCode', event.target.value)} className="code" />
          ) : (
            <output className="code readonly">{editing ? form.itemCode || '—' : (preview.data?.itemCode ?? '—')}</output>
          )}
        </Field>

        <Field label="Tên Đĩa" error={fieldErrors.discName} ocr={ocrMarks.discName}>
          <input value={form.discName} onChange={(event) => set('discName', event.target.value)} className="code" />
        </Field>

        <Field label="Khu vực">
          <select value={form.region} onChange={(event) => set('region', event.target.value)}>
            <option value="">—</option>
            {withCurrent(['A', 'B', 'C'], form.region).map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Ngày lưu mẫu" error={fieldErrors.sampleSavedDate} ocr={ocrMarks.sampleSavedDate}>
          <input type="date" value={form.sampleSavedDate} onChange={(event) => set('sampleSavedDate', event.target.value)} />
        </Field>

        <Field label="Status SP">
          <label className="check toggle">
            <input type="checkbox" checked={form.isSample} onChange={(event) => set('isSample', event.target.checked)} />
            Sample
          </label>
        </Field>

        {showPrice && (
        <Field label="Giá" error={fieldErrors.priceAmount ?? fieldErrors.priceCurrency} wide>
          <div className="price-input">
            <select
              aria-label="Loại tiền"
              value={form.priceCurrency}
              onChange={(event) => set('priceCurrency', event.target.value)}
            >
              <option value="">Loại tiền</option>
              {activeCurrencies.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code}
                </option>
              ))}
            </select>
            <input
              aria-label="Số tiền"
              inputMode="decimal"
              value={form.priceText}
              placeholder={currency?.decimals ? 'vd 0,0350' : 'vd 1.250.000'}
              onChange={(event) => set('priceText', event.target.value)}
            />
          </div>
        </Field>
        )}

        <Field label="Internal Item">
          <input value={form.internalItem} onChange={(event) => set('internalItem', event.target.value)} />
        </Field>
        <Field label="Request">
          <input value={form.request} onChange={(event) => set('request', event.target.value)} />
        </Field>
        <Field label="Note" wide>
          <textarea rows={2} value={form.note} onChange={(event) => set('note', event.target.value)} />
        </Field>
      </div>

      </section>

      <details className="card" open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
        <summary>Các cột khác của sheet cũ</summary>
        <div className="form-grid">
          <Field label="KH Duyệt">
            <select value={form.approved} onChange={(event) => set('approved', event.target.value as FormState['approved'])}>
              <option value="">Chưa rõ</option>
              <option value="yes">Đã duyệt</option>
              <option value="no">Chưa duyệt</option>
            </select>
          </Field>
          <Field label="Lệnh Sample/SX">
            <input value={form.sampleOrderRef} onChange={(event) => set('sampleOrderRef', event.target.value)} />
          </Field>
          <Field label="Lệnh SX (PDF)">
            <input value={form.productionOrderRef} onChange={(event) => set('productionOrderRef', event.target.value)} />
          </Field>
          <Field label="PO">
            <input value={form.po} onChange={(event) => set('po', event.target.value)} />
          </Field>
          <Field label="Khu vực cũ">
            <input value={form.oldRegion} onChange={(event) => set('oldRegion', event.target.value)} />
          </Field>
          <Field label="Đã In (Ngày giờ)">
            <input value={form.printedAtText} onChange={(event) => set('printedAtText', event.target.value)} />
          </Field>
          <Field label="SOI (실)">
            <input value={form.soi} onChange={(event) => set('soi', event.target.value)} />
          </Field>
          <Field label="MASO (실넘버)">
            <input value={form.maso} onChange={(event) => set('maso', event.target.value)} />
          </Field>
          <Field label="DENIER">
            <input value={form.denier} onChange={(event) => set('denier', event.target.value)} />
          </Field>
          <Field label="Số Lượng" error={fieldErrors.quantity}>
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
          {busy ? 'Đang lưu…' : editing ? 'Lưu thay đổi' : 'Lưu mẫu'}
        </button>
        <Link to={editing && can('products.view') ? `/products/${product.id}` : '/'} className="button ghost">
          Hủy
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
      ? `${ocrText ?? 'Đọc từ ảnh lệnh.'} Chưa chắc: kiểm tra lại.`
      : ocr === 'high'
        ? (ocrText ?? 'Đọc từ ảnh lệnh.')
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
