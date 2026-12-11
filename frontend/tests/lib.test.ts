import { describe, expect, test } from 'vitest'
import { formatDate, formatPrice, parseAmount } from '../src/lib/format'
import { customerLetter, significantName, suggestCodePrefix } from '../src/lib/text'

describe('customer naming', () => {
  test.each([
    ['CÔNG TY TNHH CÔNG NGHIỆP HẢI MỸ PHÚ THỌ', 'C', 'CO'],
    ['CÔNG TY SHERPANI', 'S', 'SH'],
    ['A.S.K VINA CO., LTD', 'A', 'AS'],
    ['ZZ TEST CLAUDE', 'Z', 'ZZ'],
    ['CTY CP Đức Thành', 'D', 'DU'],
    ['3M', '3', '3M'],
  ])('%s -> letter %s, prefix %s', (name, letter, prefix) => {
    expect(customerLetter(name)).toBe(letter)
    expect(suggestCodePrefix(name)).toBe(prefix)
  })

  test('a name made only of company words has no significant part', () => {
    expect(significantName('Công ty TNHH')).toBe('')
  })
})

describe('price parsing', () => {
  test.each([
    ['1.250.000', 0, '1250000'],
    ['1250000', 0, '1250000'],
    ['0,0035', 4, '0.0035'],
    ['0.035', 4, '0.035'],
    ['12,5', 0, '12.5'],
    ['1.234,56', 2, '1234.56'],
    ['007', 0, '7'],
  ])('%s (decimals %d) -> %s', (input, decimals, expected) => {
    expect(parseAmount(input, decimals)).toBe(expected)
  })

  test.each(['abc', '1,2,3', '0,00001', '-5'])('rejects %s', (input) => {
    expect(parseAmount(input, 4)).toBeNull()
  })

  test('formats with Vietnamese separators and keeps extra precision', () => {
    expect(formatPrice('1250000', 'VND', 0)).toBe('1.250.000 VND')
    expect(formatPrice('0.0350', 'USD', 4)).toBe('0,035 USD')
    expect(formatPrice('3', 'USD', 4)).toBe('3,00 USD')
  })

  test('formats ISO dates without timezone shifts', () => {
    expect(formatDate('2026-01-23')).toBe('23/01/2026')
  })
})
