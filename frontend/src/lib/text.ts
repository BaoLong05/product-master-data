/** Remove Vietnamese diacritics and upper-case, e.g. "Công ty Đức" -> "CONG TY DUC". */
export function foldUpper(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
}

const companyWords = ['CONG TY', 'CTY', 'TNHH', 'CO PHAN', 'CP', 'MTV']

/**
 * Customer name without leading company-type words ("CÔNG TY TNHH ...").
 * Must stay in sync with CustomerNaming on the server.
 */
export function significantName(name: string): string {
  let rest = foldUpper(name).replace(/[^A-Z0-9]+/g, ' ').trim()
  let changed = true
  while (changed) {
    changed = false
    for (const word of companyWords) {
      if (rest === word) return ''
      if (rest.startsWith(`${word} `)) {
        rest = rest.slice(word.length + 1).trim()
        changed = true
      }
    }
  }
  return rest
}

/** The "Học" shelf letter: first letter/digit of the significant name. */
export function customerLetter(name: string): string {
  return significantName(name).replace(/[^A-Z0-9]/g, '').slice(0, 1)
}

/** Suggested code prefix for a new customer: first two letters/digits. */
export function suggestCodePrefix(name: string): string {
  return significantName(name).replace(/[^A-Z0-9]/g, '').slice(0, 2)
}
