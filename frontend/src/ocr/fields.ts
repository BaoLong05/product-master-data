// Turning raw OCR lines of one zone into a clean value for the form.

import { foldUpper, significantName } from '../lib/text'

export type OrderField = 'customer' | 'itemName' | 'discName' | 'date'

export type OcrLine = { text: string; confidence: number }

export type FieldReading = {
  value: string
  /** high: fill and show as read; low: fill but ask the person to check. */
  certainty: 'high' | 'low'
  raw: string
}

/** Fold to lowercase ASCII letters and digits only, for comparing labels and names. */
export function fold(text: string): string {
  return foldUpper(text).toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Drop stray symbols (table borders read as "|", "—", "_") around and between words. */
function cleanLine(text: string): string {
  return text
    .split(/\s+/)
    .filter((token) => {
      const alnum = [...token].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length
      return alnum > 0 && alnum >= token.length * 0.5
    })
    .join(' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

function usable(lines: readonly OcrLine[]): OcrLine[] {
  return lines.map((line) => ({ text: cleanLine(line.text), confidence: line.confidence })).filter((line) => line.text)
}

const highConfidence = 80
/** Lines read with less confidence than this are noise (table borders, stains, pins). */
const noise = 30

/** Confidence of several lines, weighted by length; any weak line makes the whole field weak. */
function confidenceOf(lines: readonly OcrLine[]): number {
  const total = lines.reduce((sum, line) => sum + line.text.length, 0)
  const weighted = lines.reduce((sum, line) => sum + line.confidence * line.text.length, 0) / Math.max(1, total)
  return Math.min(...lines.map((line) => line.confidence)) < 50 ? Math.min(weighted, highConfidence - 1) : weighted
}

function parseDate(lines: readonly OcrLine[]): FieldReading | null {
  for (const line of lines) {
    const compact = line.text.replace(/\s+/g, '').replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
    const iso = /(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(compact)
    const dmy = /(\d{1,2})[-./](\d{1,2})[-./](\d{4})/.exec(compact)
    const [year, month, day] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : []
    if (!year || !month || !day) continue
    const y = Number(year)
    const m = Number(month)
    const d = Number(day)
    const date = new Date(Date.UTC(y, m - 1, d))
    if (y < 2000 || y > 2100 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) continue
    return {
      value: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      certainty: line.confidence >= highConfidence ? 'high' : 'low',
      raw: line.text,
    }
  }
  return null
}

function parseDiscName(lines: readonly OcrLine[]): FieldReading | null {
  for (const line of lines) {
    const match = /([A-Z]{1,3})\s*-\s*([0-9A-Z]{3,8})/.exec(line.text.toUpperCase())
    if (!match) continue
    return {
      value: `${match[1]}-${match[2]!.replace(/O/g, '0')}`,
      certainty: line.confidence >= highConfidence ? 'high' : 'low',
      raw: line.text,
    }
  }
  return null
}

/** Item names in the sheet end in "_<number>"; OCR often loses that underscore. */
function parseItemName(lines: readonly OcrLine[]): FieldReading | null {
  const chosen = lines.filter((line) => line.confidence >= noise)
  if (chosen.length === 0) return null
  const raw = chosen.map((line) => line.text).join(' ')
  const value = raw.replace(/\s+/g, ' ').replace(/(?:\s*_\s*|\s+)([0-9Il!|])$/, (_, digit: string) => `_${/\d/.test(digit) ? digit : '1'}`)
  return { value, certainty: confidenceOf(chosen) >= highConfidence ? 'high' : 'low', raw }
}

function parseText(lines: readonly OcrLine[]): FieldReading | null {
  const good = lines.filter((line) => line.confidence >= noise)
  if (good.length === 0) return null
  const raw = good.map((line) => line.text).join(' ')
  return { value: raw.replace(/\s+/g, ' '), certainty: confidenceOf(good) >= highConfidence ? 'high' : 'low', raw }
}

export function parseField(field: OrderField, lines: readonly OcrLine[]): FieldReading | null {
  const clean = usable(lines)
  switch (field) {
    case 'date':
      return parseDate(clean)
    case 'discName':
      return parseDiscName(clean)
    case 'itemName':
      return parseItemName(clean)
    case 'customer':
      return parseText(clean)
  }
}

/** Line by line, the more confident of two readings of the same zone. */
export function mergeLines(a: readonly OcrLine[], b: readonly OcrLine[]): OcrLine[] | null {
  if (a.length !== b.length) return null
  return a.map((line, index) => (b[index]!.confidence > line.confidence ? b[index]! : line))
}

/** Pick the better of two readings of the same zone (different image clean-ups). */
export function better(a: FieldReading | null, b: FieldReading | null): FieldReading | null {
  if (!a || !b) return a ?? b
  if (a.certainty !== b.certainty) return a.certainty === 'high' ? a : b
  return b.value.length > a.value.length ? b : a
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0]!
    previous[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j]!
      previous[j] = Math.min(above + 1, previous[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return previous[b.length]!
}

export function similarity(a: string, b: string): number {
  const x = fold(a)
  const y = fold(b)
  if (!x || !y) return 0
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length)
}

/**
 * The customer in the catalogue closest to what was read. Printed names may differ in an accent
 * ("HẢI" on the sheet, "HÀI" in the list), so names are compared without accents and spaces.
 */
export function matchCustomer<T extends { name: string }>(
  read: string,
  customers: readonly T[],
): { customer: T; score: number } | null {
  let best: { customer: T; score: number } | null = null
  for (const customer of customers) {
    // Compare with and without the leading "CÔNG TY TNHH" words, which OCR may garble or drop.
    const score = Math.max(similarity(read, customer.name), similarity(significantName(read), significantName(customer.name)))
    if (!best || score > best.score) best = { customer, score }
  }
  return best && best.score >= 0.75 ? best : null
}
