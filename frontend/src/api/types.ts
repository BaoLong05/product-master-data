// Contract types for the v2 HTTP API (JSON, camelCase).

export type Role = 'admin' | 'staff'

export type Permission =
  | 'products.view'
  | 'products.create'
  | 'products.edit'
  | 'products.delete'
  | 'prices.view'
  | 'catalogs.manage'
  | 'imports.excel'
  | 'photos.legacy'
  | 'logs.view'

export type CurrentUser = {
  id: number
  userName: string
  displayName: string
  role: Role
  /** Effective permissions (an admin holds all of them). */
  permissions: Permission[]
  email?: string | null
  phone?: string | null
  /** Profile picture (256 px square), or null for initials. */
  avatarUrl?: string | null
}

export type PhotoKind = 'order' | 'sample' | 'legacy'

export type Photo = {
  id: number
  kind: PhotoKind
  width: number
  height: number
  createdAt: string
  thumbUrl: string
  viewUrl: string
  originalUrl: string
}

export type ProductPhotos = {
  order: Photo | null
  sample: Photo | null
  legacy: Photo[]
}

/** Editable product fields; shared by the create/update request and the response. */
export type ProductFields = {
  customerId: number | null
  customerName: string | null
  customerLetter: string | null
  itemName: string | null
  mCode: string | null
  itemCode: string | null
  productType: string | null
  status: string | null
  approved: boolean | null
  sampleOrderRef: string | null
  oldRegion: string | null
  sampleSavedDate: string | null
  po: string | null
  productionOrderRef: string | null
  note: string | null
  printedAtText: string | null
  discName: string | null
  soi: string | null
  maso: string | null
  denier: string | null
  /** Decimal as a string, e.g. "0.0035", to avoid floating point. */
  priceAmount: string | null
  priceCurrency: string | null
  region: string | null
  quantity: number | null
  legacyPicUrl: string | null
  internalItem: string | null
  request: string | null
}

export type Product = ProductFields & {
  id: number
  version: number
  enteredAt: string | null
  mCodeLegacyDuplicate: boolean
  photos: ProductPhotos
  createdAt: string
  updatedAt: string
  createdByName: string | null
  updatedByName: string | null
}

export type NewCustomerInput = { name: string; codePrefix: string }

export type ProductInput = Omit<ProductFields, 'customerName' | 'legacyPicUrl'> & {
  newCustomer: NewCustomerInput | null
}

export type UpdateProductInput = ProductInput & { version: number }

/** A company's "book" of items; name null = items without a company. */
export type Folder = {
  name: string | null
  itemCount: number
  lastEnteredAt: string | null
  duplicateCount: number
  covers: string[]
}

export type ProductPage = {
  items: Product[]
  page: number
  pageSize: number
  total: number
}

export type NextCodes = { mCode: string; itemCode: string | null }

export type HistoryEntry = {
  id: number
  occurredAt: string
  actorName: string | null
  action: string
  details: Record<string, unknown>
}

export type Customer = { id: number; name: string; codePrefix: string; letter: string; isActive: boolean }
export type ProductType = { id: number; name: string; typeCode: string; sortOrder: number; isActive: boolean }
export type ItemName = { id: number; name: string; sortOrder: number; isActive: boolean }
export type Currency = { code: string; name: string; decimals: number; sortOrder: number; isActive: boolean }

export type Catalogs = {
  customers: Customer[]
  productTypes: ProductType[]
  itemNames: ItemName[]
  currencies: Currency[]
}

export type UserAccount = {
  id: number
  userName: string
  displayName: string
  role: Role
  isActive: boolean
  permissions: Permission[]
  createdAt: string
  avatarUrl?: string | null
}

export type ImportIssue = { row: number; column: string; value: string; reason: string }

export type ImportPreview = {
  token: string
  fileName: string
  worksheet: string
  totalRows: number
  skippedPlaceholderRows: number
  duplicateMCodeRows: number
  newCustomers: number
  invalidValueCount: number
  issues: ImportIssue[]
  alreadyImported: boolean
}

export type ImportResult = {
  importId: number
  rowsInserted: number
  duplicateMCodes: number
  invalidValues: number
}

export type ImportSummary = ImportResult & { fileName: string; createdAt: string; createdByName: string | null }

export type LegacyCandidate = { productId: number; mCode: string | null; itemCode: string | null }

export type LegacyPhotoScan = {
  token: string
  folder: string
  totalFiles: number
  matched: number
  alreadyLinked: number
  ambiguous: { file: string; candidates: LegacyCandidate[] }[]
  unmatched: string[]
}

export type LegacyJobStatus = {
  token: string
  state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'
  total: number
  processed: number
  linked: number
  skipped: number
  failed: { file: string; reason: string }[]
}

export type ApiErrorBody = {
  code?: string
  title?: string
  detail?: string
  errors?: Record<string, string[]>
}

export type ImageSearchStatus = {
  /** False while the model file is missing on the server. */
  available: boolean
  /** The stored vectors have been loaded. */
  ready: boolean
  indexed: number
  total: number
  failed: number
  indexing: boolean
}

export type ImageSearchHit = {
  productId: number
  mCode: string | null
  itemCode: string | null
  customerName: string | null
  itemName: string | null
  productType: string | null
  photoId: number
  photoKind: PhotoKind
  thumbUrl: string
  /** Cosine similarity of the best matching region pair, 0..1. */
  score: number
}

export type ImageSearchResponse = {
  results: ImageSearchHit[]
  status: ImageSearchStatus
  elapsedMs: number
}

/** Part of the picture to search with, as fractions of its width and height. */
export type CropRect = { x: number; y: number; w: number; h: number }
