// Generated from the reference photos in C:\cv\OCR (coordinates in pixels of those photos).
// Anchors are printed labels of the form; zones are the boxes the user marked in red.

import type { OrderField } from './fields'

export type OrderTemplate = {
  id: string
  title: string
  anchors: readonly (readonly [string, number, number])[]
  zones: Readonly<Partial<Record<OrderField, readonly [number, number, number, number]>>>
  /** Product type of every sample on this form, used when the item name names none. */
  defaultProductType?: string
}

export const templates: readonly OrderTemplate[] = [
  {
    id: 'lenh-san-xuat',
    title: 'LỆNH SẢN XUẤT',
    anchors: [
      ['sample', 416, 235], ['don', 1054, 279], ['hang', 1157, 278], ['moi', 1260, 270],
      ['item', 255, 316], ['name', 341, 312], ['don', 1056, 358], ['hang', 1158, 357],
      ['lap', 1248, 355], ['lai', 1320, 352], ['production', 299, 390], ['lan', 1080, 438],
      ['san', 1156, 442], ['xuat', 1244, 434], ['don', 1338, 438], ['mau', 507, 563],
      ['goc', 623, 558], ['cong', 1102, 552], ['vat', 334, 692], ['con', 468, 686],
      ['hang', 562, 685], ['hay', 657, 682], ['mua', 748, 678], ['kho', 571, 804],
      ['ngay', 1030, 796], ['giao', 1136, 796], ['hang', 1240, 793], ['hang', 594, 922],
      ['vat', 1120, 998], ['hang', 1584, 980], ['quan', 1126, 1194], ['nguoi', 1432, 1190],
      ['san', 1549, 1182], ['xuat', 1648, 1172], ['hang', 1765, 1178], ['chu', 294, 1371],
      ['note', 413, 1374], ['ldigital', 1056, 1779], ['print', 1198, 1775], ['page', 1780, 2328],
    ],
    zones: {
      itemName: [420, 252, 932, 378],
      customer: [1340, 452, 1810, 580],
      date: [1365, 605, 1770, 700],
    },
  },
  {
    id: 'lenh-sample',
    title: 'LENH SAMPLE (Glorytex)',
    defaultProductType: 'Woven Label',
    anchors: [
      ['glorytex', 308, 296], ['vinacoltd', 516, 299], ['lenh', 755, 362], ['sample', 876, 362],
      ['khach', 894, 420], ['hang', 976, 422], ['ten', 912, 492], ['dia', 963, 494],
      ['buyer', 254, 506], ['ngay', 892, 573], ['luong', 1186, 576], ['unit', 1390, 574],
      ['product', 276, 640], ['cai', 1389, 691], ['cai', 1390, 789], ['mau', 1201, 856],
      ['mau', 600, 885], ['thuong', 370, 1007], ['satin', 359, 1174], ['dau', 864, 1852],
      ['may', 1190, 1928], ['giam', 1467, 1928], ['doc', 1538, 1928], ['date', 249, 2030],
      ['date', 857, 2026], ['date', 1146, 2031], ['ten', 214, 2132], ['ten', 552, 2136],
      ['sign', 601, 2135], ['ten', 832, 2131], ['ten', 1114, 2135], ['sign', 1162, 2138],
      ['ten', 1407, 2138], ['sign', 1454, 2138], ['page', 1566, 2242],
    ],
    zones: {
      customer: [1067, 397, 1633, 475],
      discName: [1067, 480, 1633, 547],
      itemName: [200, 542, 797, 608],
      date: [800, 608, 1063, 670],
    },
  },
]
