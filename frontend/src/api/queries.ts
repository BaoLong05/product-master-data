import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson, apiVoid, toQueryString } from './client'
import type {
  Catalogs,
  CropRect,
  CurrentUser,
  Currency,
  Customer,
  Folder,
  HistoryEntry,
  ImageSearchResponse,
  ImageSearchStatus,
  ImportPreview,
  ImportResult,
  ImportSummary,
  ItemName,
  LegacyJobStatus,
  LegacyPhotoScan,
  NextCodes,
  Permission,
  Photo,
  PhotoKind,
  Product,
  ProductInput,
  ProductPage,
  ProductType,
  Role,
  UpdateProductInput,
  UserAccount,
} from './types'

export const queryKeys = {
  me: ['me'] as const,
  catalogs: ['catalogs'] as const,
  products: ['products'] as const,
  productList: (params: ProductListParams) => ['products', 'list', params] as const,
  product: (id: number) => ['products', 'detail', id] as const,
  history: (id: number) => ['products', 'history', id] as const,
  users: ['users'] as const,
  imports: ['imports'] as const,
}

// --- Products -----------------------------------------------------------

export type ProductListParams = {
  q: string
  page: number
  pageSize: number
  sort: string
  dir: 'asc' | 'desc'
  filters: Record<string, string>
  duplicates: boolean
  noPhoto: boolean
  /** Only this company's items (NO_CUSTOMER: items without one); null = every company. */
  customer: string | null
}

/** The "customer" value meaning items that have no company. */
export const NO_CUSTOMER = '__none__'
export type FolderSort = 'name' | 'count' | 'recent'

export function useFolders(q: string, sort: FolderSort) {
  return useQuery({
    queryKey: ['products', 'folders', q, sort] as const,
    queryFn: ({ signal }) => apiJson<Folder[]>(`/api/products/folders${toQueryString({ q: q.trim(), sort })}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
}

export function productListPath(params: ProductListParams): string {
  const filters = Object.fromEntries(
    Object.entries(params.filters)
      .filter(([, value]) => value.trim() !== '')
      .map(([key, value]) => [`f.${key}`, value.trim()]),
  )
  return `/api/products${toQueryString({
    q: params.q.trim(),
    page: params.page,
    pageSize: params.pageSize,
    sort: params.sort,
    dir: params.dir,
    duplicates: params.duplicates,
    noPhoto: params.noPhoto,
    customer: params.customer ?? undefined,
    ...filters,
  })}`
}

export function useProductList(params: ProductListParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.productList(params),
    queryFn: ({ signal }) => apiJson<ProductPage>(productListPath(params), { signal }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useProduct(id: number, enabled = true) {
  return useQuery({
    queryKey: queryKeys.product(id),
    queryFn: ({ signal }) => apiJson<Product>(`/api/products/${id}`, { signal }),
    enabled: enabled && id > 0,
  })
}

export function useProductHistory(id: number, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.history(id),
    queryFn: ({ signal }) => apiJson<HistoryEntry[]>(`/api/products/${id}/history`, { signal }),
    enabled,
  })
}

export function useNextCodes(customerId: number | null, codePrefix: string, productType: string | null) {
  const params = { customerId, prefix: customerId ? null : codePrefix, productType }
  return useQuery({
    queryKey: ['next-codes', params],
    queryFn: ({ signal }) => apiJson<NextCodes>(`/api/products/next-codes${toQueryString(params)}`, { signal }),
    staleTime: 0,
  })
}

export function useCreateProduct() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: ProductInput) => apiJson<Product>('/api/products', { method: 'POST', body: input }),
    onSuccess: (product) => {
      client.setQueryData(queryKeys.product(product.id), product)
      void client.invalidateQueries({ queryKey: queryKeys.products })
      void client.invalidateQueries({ queryKey: queryKeys.catalogs })
    },
  })
}

export function useUpdateProduct(id: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateProductInput) => apiJson<Product>(`/api/products/${id}`, { method: 'PUT', body: input }),
    onSuccess: (product) => {
      client.setQueryData(queryKeys.product(product.id), product)
      void client.invalidateQueries({ queryKey: queryKeys.products })
      void client.invalidateQueries({ queryKey: queryKeys.catalogs })
    },
  })
}

export function useDeleteProduct() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, version }: { id: number; version: number }) =>
      apiVoid(`/api/products/${id}${toQueryString({ version })}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.products }),
  })
}

export function useUploadPhoto(productId: number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ kind, file }: { kind: Exclude<PhotoKind, 'legacy'>; file: Blob }) => {
      const form = new FormData()
      form.append('file', file, file instanceof File ? file.name : `${kind}.jpg`)
      return apiJson<Photo>(`/api/products/${productId}/photos/${kind}`, { method: 'POST', body: form })
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.product(productId) })
      void client.invalidateQueries({ queryKey: queryKeys.products })
    },
  })
}

// --- Catalogs -----------------------------------------------------------

export function useCatalogs() {
  return useQuery({
    queryKey: queryKeys.catalogs,
    queryFn: ({ signal }) => apiJson<Catalogs>('/api/catalogs', { signal }),
    staleTime: 60_000,
  })
}

type CatalogResource = 'customers' | 'product-types' | 'item-names' | 'currencies'

function useCatalogSave<TInput>(resource: CatalogResource) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: number | string | null; input: TInput }) =>
      id === null
        ? apiJson<unknown>(`/api/admin/${resource}`, { method: 'POST', body: input })
        : apiJson<unknown>(`/api/admin/${resource}/${encodeURIComponent(String(id))}`, { method: 'PUT', body: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.catalogs }),
  })
}

export const useSaveCustomer = () => useCatalogSave<Omit<Customer, 'id'>>('customers')
export const useSaveProductType = () => useCatalogSave<Omit<ProductType, 'id'>>('product-types')
export const useSaveItemName = () => useCatalogSave<Omit<ItemName, 'id'>>('item-names')
export const useSaveCurrency = () => useCatalogSave<Currency>('currencies')

// --- Users --------------------------------------------------------------

export function useUsers() {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: ({ signal }) => apiJson<UserAccount[]>('/api/admin/users', { signal }),
  })
}

export type UserInput = { userName: string; displayName: string; role: Role; password: string; permissions: Permission[] }
export type UserUpdate = { displayName: string; role: Role; isActive: boolean; permissions: Permission[] }

export function useCreateUser() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: UserInput) => apiJson<UserAccount>('/api/admin/users', { method: 'POST', body: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.users }),
  })
}

export function useUpdateUser() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: UserUpdate }) =>
      apiJson<UserAccount>(`/api/admin/users/${id}`, { method: 'PUT', body: input }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.users }),
  })
}

export function useResetPassword() {
  return useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) =>
      apiVoid(`/api/admin/users/${id}/password`, { method: 'POST', body: { password } }),
  })
}

// --- Own profile --------------------------------------------------------

export function useUpdateProfile() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { displayName: string; email: string; phone: string }) =>
      apiJson<CurrentUser>('/api/auth/me', { method: 'PUT', body: input }),
    onSuccess: (me) => client.setQueryData(queryKeys.me, me),
  })
}

export function useProfilePicture() {
  const client = useQueryClient()
  const upload = useMutation({
    mutationFn: (file: Blob) => {
      const form = new FormData()
      form.append('file', file, 'avatar.jpg')
      return apiJson<CurrentUser>('/api/auth/me/avatar', { method: 'POST', body: form })
    },
    onSuccess: (me) => client.setQueryData(queryKeys.me, me),
  })
  const remove = useMutation({
    mutationFn: () => apiJson<CurrentUser>('/api/auth/me/avatar', { method: 'DELETE' }),
    onSuccess: (me) => client.setQueryData(queryKeys.me, me),
  })
  return { upload, remove }
}

export function useChangeOwnPassword() {
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiVoid('/api/auth/password', { method: 'POST', body: input }),
  })
}

// --- Excel import & legacy photos ---------------------------------------

export function useImports() {
  return useQuery({
    queryKey: queryKeys.imports,
    queryFn: ({ signal }) => apiJson<ImportSummary[]>('/api/admin/imports', { signal }),
  })
}

export function usePreviewImport() {
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file, file.name)
      return apiJson<ImportPreview>('/api/admin/imports/preview', { method: 'POST', body: form })
    },
  })
}

export function useCommitImport() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (token: string) => apiJson<ImportResult>(`/api/admin/imports/${token}/commit`, { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.imports })
      void client.invalidateQueries({ queryKey: queryKeys.products })
      void client.invalidateQueries({ queryKey: queryKeys.catalogs })
    },
  })
}

export function useScanLegacyPhotos() {
  return useMutation({
    mutationFn: (folder: string) =>
      apiJson<LegacyPhotoScan>('/api/admin/legacy-photos/scan', { method: 'POST', body: { folder } }),
  })
}

export function useLinkLegacyPhotos() {
  return useMutation({
    mutationFn: (token: string) =>
      apiJson<LegacyJobStatus>(`/api/admin/legacy-photos/${token}/commit`, { method: 'POST' }),
  })
}

/** Progress of a background linking job; polls every 2 s until it finishes. */
export function useLegacyJob(token: string | null) {
  const client = useQueryClient()
  return useQuery({
    queryKey: ['legacy-job', token],
    queryFn: async ({ signal }) => {
      const status = await apiJson<LegacyJobStatus>(`/api/admin/legacy-photos/${token}`, { signal })
      if (status.state === 'done') void client.invalidateQueries({ queryKey: queryKeys.products })
      return status
    },
    enabled: token !== null,
    refetchInterval: (query) => (query.state.data && ['done', 'failed', 'stopped'].includes(query.state.data.state) ? false : 2000),
  })
}

// --- Search by photo ----------------------------------------------------

/** Indexing progress; polled while the library is still being indexed. */
export function useImageSearchStatus(enabled = true) {
  return useQuery({
    queryKey: ['search', 'photo', 'status'] as const,
    queryFn: ({ signal }) => apiJson<ImageSearchStatus>('/api/search/photo/status', { signal }),
    enabled,
    refetchInterval: (query) => (query.state.data?.indexing || query.state.data?.ready === false ? 5000 : false),
  })
}

export function useImageSearch() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ file, crop }: { file: Blob; crop: CropRect | null }) => {
      const form = new FormData()
      form.append('file', file, 'tim-kiem.jpg')
      if (crop) {
        form.append('cropX', crop.x.toFixed(4))
        form.append('cropY', crop.y.toFixed(4))
        form.append('cropW', crop.w.toFixed(4))
        form.append('cropH', crop.h.toFixed(4))
      }
      return apiJson<ImageSearchResponse>('/api/search/photo', { method: 'POST', body: form })
    },
    onSuccess: (data) => client.setQueryData(['search', 'photo', 'status'], data.status),
  })
}

// --- Logs (admin) -------------------------------------------------------

export type FieldChange = { field: string; from: string | null; to: string | null }

export type ActivityPerson = {
  userId: number | null
  userName: string | null
  displayName: string | null
  avatarUrl: string | null
  created: number
  updated: number
  deleted: number
  photos: number
  logins: number
  total: number
  first: string
  last: string
}

export type ActivityEvent = {
  id: number
  at: string
  actorId: number | null
  actorName: string | null
  actorUserName: string | null
  actorAvatarUrl: string | null
  action: string
  targetType: string
  targetId: number | null
  mCode: string | null
  itemCode: string | null
  customerName: string | null
  targetDeleted: boolean
  targetUserName: string | null
  details: Record<string, unknown> | null
}

export type ActivityResponse = { date: string; people: ActivityPerson[]; events: ActivityEvent[]; total: number; page: number; pageSize: number }
export type ActivityCategory = 'all' | 'products' | 'photos' | 'signin' | 'accounts' | 'settings' | 'imports'
export type ActivityParams = { date: string; userId: number | null; category: ActivityCategory; page: number }

/** How often the log page asks again while "live" is on. */
export const LIVE_REFRESH_MS = 3000

const live = (on: boolean) => ({ refetchInterval: on ? LIVE_REFRESH_MS : (false as const), refetchIntervalInBackground: on })

export function useActivity(params: ActivityParams, isLive = true) {
  return useQuery({
    queryKey: ['admin-activity', params],
    queryFn: ({ signal }) =>
      apiJson<ActivityResponse>(
        `/api/admin/activity${toQueryString({ date: params.date, userId: params.userId, category: params.category === 'all' ? null : params.category, page: params.page })}`,
        { signal },
      ),
    placeholderData: (previous) => previous,
    ...live(isLive),
  })
}

export type LogLine = { at: string; level: string; message: string; exception: string | null; userName: string | null; source: string | null }
export type SystemLogResponse = { date: string; days: string[]; lines: LogLine[]; matched: number; truncated: boolean }
export type LogLevelFilter = 'all' | 'warning' | 'error'

export function useSystemLog(date: string, level: LogLevelFilter, q: string, isLive = true) {
  return useQuery({
    queryKey: ['admin-logs', date, level, q],
    queryFn: ({ signal }) => apiJson<SystemLogResponse>(`/api/admin/logs${toQueryString({ date, level, q: q || null })}`, { signal }),
    placeholderData: (previous) => previous,
    ...live(isLive),
  })
}

export type DailyCount = { userId: number | null; created: number; updated: number; deleted: number; photos: number; logins: number; total: number }
export type DailyDay = { date: string; people: DailyCount[]; totals: DailyCount }
export type DailyResponse = { from: string; to: string; days: DailyDay[]; people: ActivityPerson[] }

export function useDailyActivity(params: { from: string; to: string; userId: number | null }, isLive = true) {
  return useQuery({
    queryKey: ['admin-activity-daily', params],
    queryFn: ({ signal }) => apiJson<DailyResponse>(`/api/admin/activity/daily${toQueryString(params)}`, { signal }),
    placeholderData: (previous) => previous,
    ...live(isLive),
  })
}

export type LogAccount = { id: number; userName: string; displayName: string; isActive: boolean; avatarUrl: string | null }

/** Everyone, for the log page's "person" filter (the account screen itself stays admin-only). */
export function useLogPeople() {
  return useQuery({
    queryKey: ['admin-activity-people'],
    queryFn: ({ signal }) => apiJson<LogAccount[]>('/api/admin/activity/people', { signal }),
    staleTime: 60_000,
  })
}

// --- Sample cards (print) ----------------------------------------------

export type LabelItem = {
  id: number
  mCode: string | null
  customerName: string | null
  itemCode: string | null
  itemName: string | null
  productType: string | null
  status: string | null
  customerLetter: string | null
  /** yyyy-MM-dd: the sample's saved date, else the day it was entered. */
  date: string | null
  /** Null when the item has no disc code (the row is then left off the card). */
  discName: string | null
}

export type LabelResponse = { customer: string | null; items: LabelItem[] }

/** What to print: whole companies (NO_CUSTOMER for items without one) and/or chosen items. */
export type LabelSource = { customers: string[]; ids: number[] }

export function labelsPath({ customers, ids }: LabelSource): string {
  const search = new URLSearchParams()
  for (const customer of customers) search.append('customer', customer)
  if (ids.length) search.set('ids', ids.join(','))
  return `/api/products/labels?${search.toString()}`
}

/** Companies first (each by code), then the chosen items in their order; nothing twice. */
export function useLabels(source: LabelSource) {
  return useQuery({
    queryKey: ['labels', source],
    queryFn: ({ signal }) => apiJson<LabelResponse>(labelsPath(source), { signal }),
    enabled: source.customers.length > 0 || source.ids.length > 0,
    placeholderData: keepPreviousData,
  })
}
