const dateTime = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Bangkok',
})

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date)
}

const dayOnly = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** A timestamp shown as its local day: "2026-11-18T06:42:57Z" -> "18/11/2026". */
export function formatDay(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dayOnly.format(date)
}

/** "2026-01-23" -> "23/01/2026" without timezone shifts. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value
}

/**
 * Format a decimal string: Vietnamese separators, at least min(decimals, 2) decimals (3 -> "3,00 USD"),
 * never dropping precision that was entered (0.0035 -> "0,0035").
 */
export function formatPrice(amount: string | null, currency: string | null, decimals = 0): string {
  if (amount === null || amount === '') return ''
  const [whole = '0', fraction = ''] = amount.split('.')
  const trimmedFraction = fraction.replace(/0+$/, '')
  const shownFraction = trimmedFraction.padEnd(Math.min(decimals, 2), '0')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const number = shownFraction ? `${grouped},${shownFraction}` : grouped
  return currency ? `${number} ${currency}` : number
}

/**
 * Parse what a person typed into a canonical decimal string ("1250000", "0.0035").
 * A comma is always the decimal mark (Vietnamese style). Dots group thousands when the
 * currency has no decimals (VND) or when there are several of them; otherwise a single
 * dot is the decimal mark (USD "0.035").
 */
export function parseAmount(input: string, currencyDecimals = 0): string | null {
  const text = input.replace(/\s/g, '')
  if (text === '') return null
  let normalized: string
  if (text.includes(',')) {
    normalized = text.replace(/\./g, '').replace(',', '.')
  } else if (currencyDecimals === 0 || (text.match(/\./g) ?? []).length > 1) {
    normalized = text.replace(/\./g, '')
  } else {
    normalized = text
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null
  const [whole = '0', fraction] = normalized.split('.')
  if (fraction !== undefined && fraction.length > 4) return null
  const cleanWhole = whole.replace(/^0+(?=\d)/, '')
  return fraction ? `${cleanWhole}.${fraction}` : cleanWhole
}
