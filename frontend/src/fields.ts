import type { Product } from './api/types'
import { t } from './lib/i18n'

export type ColumnKind = 'text' | 'date' | 'datetime' | 'boolean' | 'number' | 'price' | 'photo' | 'code'

export type ProductColumn = {
  /** Field key in the API; also the sort/filter key. */
  key: string
  /**
   * Header in the current language (text key col.<key>); in Vietnamese exactly as in the legacy
   * Excel sheet, so staff recognise it.
   */
  readonly label: string
  kind: ColumnKind
  /** Shown by default in the catalog table. */
  defaultVisible: boolean
  sortable: boolean
  filterable: boolean
  width: number
}

const col = (
  key: string,
  _sheetHeader: string,
  kind: ColumnKind,
  width: number,
  options: Partial<Pick<ProductColumn, 'defaultVisible' | 'sortable' | 'filterable'>> = {},
): ProductColumn => ({
  key,
  get label() {
    return t(`col.${key}`)
  },
  kind,
  width,
  defaultVisible: options.defaultVisible ?? true,
  sortable: options.sortable ?? kind !== 'photo',
  filterable: options.filterable ?? (kind === 'text' || kind === 'code'),
})

/** The 27 columns of the legacy DATA sheet, in sheet order, plus price. */
export const productColumns: ProductColumn[] = [
  col('enteredAt', 'DATE', 'datetime', 150),
  col('customerName', 'Tên Công Ty', 'text', 200),
  col('itemName', 'Item Name', 'text', 260),
  col('mCode', 'M.CODE', 'code', 170),
  col('itemCode', 'Item Code', 'code', 130),
  col('productType', 'Product Type', 'text', 130),
  col('status', 'Status SP', 'text', 100),
  col('approved', 'KH Duyệt', 'boolean', 90),
  col('sampleOrderRef', 'Lệnh Sample/SX', 'text', 180, { defaultVisible: false }),
  col('customerLetter', 'Tên Công Ty Chữ Cái', 'text', 90),
  col('oldRegion', 'Khu vực cũ', 'text', 100, { defaultVisible: false }),
  col('sampleSavedDate', 'Ngày lưu mẫu', 'date', 120),
  col('photos', 'PIC (Hình)', 'photo', 110),
  col('po', 'PO', 'text', 120, { defaultVisible: false }),
  col('productionOrderRef', 'Lệnh SX (PDF)', 'text', 160, { defaultVisible: false }),
  col('note', 'Note', 'text', 180),
  col('printedAtText', 'Đã In (Ngày giờ)', 'text', 130, { defaultVisible: false }),
  col('discName', 'Tên Đĩa', 'code', 130),
  col('soi', 'SOI (실)', 'text', 140, { defaultVisible: false }),
  col('maso', 'MASO (실넘버)', 'text', 140, { defaultVisible: false }),
  col('denier', 'DENIER', 'text', 100, { defaultVisible: false }),
  col('price', 'Giá', 'price', 130, { sortable: true }),
  col('region', 'Khu vực', 'text', 80),
  col('quantity', 'Số Lượng', 'number', 90, { defaultVisible: false }),
  col('legacyPicUrl', 'PIC URL (text)', 'text', 160, { defaultVisible: false, sortable: false }),
  col('internalItem', 'Internal Item', 'text', 140, { defaultVisible: false }),
  col('request', 'Request', 'text', 140, { defaultVisible: false }),
]

export const defaultVisibleColumns = productColumns.filter((column) => column.defaultVisible).map((column) => column.key)

export function columnByKey(key: string): ProductColumn | undefined {
  return productColumns.find((column) => column.key === key)
}

/** Raw value of a column for display (photos and price are rendered separately). */
export function columnValue(product: Product, key: string): unknown {
  return (product as unknown as Record<string, unknown>)[key]
}
