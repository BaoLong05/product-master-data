import { describe, expect, test } from 'vitest'
import { fitHomography, project, ransacHomography, type Match } from '../src/ocr/homography'
import { matchCustomer, mergeLines, parseField } from '../src/ocr/fields'
import { fitsTemplate, minimumLabels } from '../src/ocr/match'
import { assessQuality } from '../src/ocr/quality'
import { binarizeWithoutLines, gray, laplacianVariance, otsu, warpZone } from '../src/ocr/raster'
import { templates } from '../src/ocr/templates'

// A photo of the sheet: shifted, scaled, rotated about 4° and seen slightly from the side.
const photo = [0.9, -0.06, 140, 0.07, 0.92, 60, 0.00002, -0.00001, 1]

describe('homography', () => {
  test('four points give back the exact mapping', () => {
    const from = [[0, 0], [1000, 0], [1000, 1400], [0, 1400]] as const
    const to = from.map(([x, y]) => project(photo, x, y))
    const h = fitHomography(from, to)!
    const [x, y] = project(h, 500, 700)
    const [ex, ey] = project(photo, 500, 700)
    expect(x).toBeCloseTo(ex, 3)
    expect(y).toBeCloseTo(ey, 3)
  })

  test('RANSAC ignores words that match a label by accident', () => {
    const matches: Match[] = []
    for (let i = 0; i < 20; i++) {
      const from = [(i * 97) % 1800, (i * 211) % 2400] as const
      matches.push({ from, to: project(photo, from[0], from[1]), key: `a${i}` })
    }
    // Eight wrong matches ("hàng" appears many times on the sheet).
    for (let i = 0; i < 8; i++) matches.push({ from: [i * 150, 300], to: [1900 - i * 90, 2000 - i * 50], key: `b${i}` })
    const fit = ransacHomography(matches, 20)!
    expect(fit.inliers).toBe(20)
    const [x] = project(fit.h, 900, 1200)
    expect(x).toBeCloseTo(project(photo, 900, 1200)[0], 0)
  })
})

describe('recognising the form', () => {
  const asSeen = (templateIndex: number, keep: number) =>
    templates[templateIndex]!.anchors.slice(0, keep).map(([key, x, y]) => {
      const [px, py] = project(photo, x, y)
      return { key, x: px + 3, y: py - 2 }
    })

  test('each form is recognised from its own printed labels', () => {
    templates.forEach((template, index) => {
      expect(fitsTemplate(templates, asSeen(index, 30), 3000)?.template.id).toBe(template.id)
    })
  })

  test('too few labels (a cropped or foreign page) is not a match', () => {
    expect(fitsTemplate(templates, asSeen(0, minimumLabels - 1), 3000)).toBeNull()
    expect(fitsTemplate(templates, [{ key: 'invoice', x: 10, y: 10 }], 3000)).toBeNull()
  })
})

describe('reading a field', () => {
  const lines = (...entries: [string, number][]) => entries.map(([text, confidence]) => ({ text, confidence }))

  test('dates in either layout become ISO dates', () => {
    expect(parseField('date', lines(['| 9-3-2026 :', 90]))?.value).toBe('2026-03-09')
    expect(parseField('date', lines(['2026-01-23 |', 95]))?.value).toBe('2026-01-23')
    expect(parseField('date', lines(['31-2-2026', 95]))).toBeNull()
  })

  test('item names keep the trailing "_<n>" OCR tends to lose', () => {
    const reading = parseField('itemName', lines(['SAMPLE MR KIM 9-3_DUKE_HANG', 91], ['TAG 1', 85], ['_— #“5*s^', 12]))
    expect(reading).toMatchObject({ value: 'SAMPLE MR KIM 9-3_DUKE_HANG TAG_1', certainty: 'high' })
  })

  test('a weak line makes the field one to check', () => {
    expect(parseField('itemName', lines(['hansen label_H-01211-HH_HELLY HANSEN_1', 90], ['x2', 40]))?.certainty).toBe('low')
  })

  test('disc names are cleaned of table borders', () => {
    expect(parseField('discName', lines(['| H-OO553 —', 88]))?.value).toBe('H-00553')
  })

  test('two clean-ups of a zone are combined line by line', () => {
    const merged = mergeLines(lines(['SAMPLE', 82], ['TAG_1', 71]), lines(['SAMPLE', 90], ['TAG1', 29]))
    expect(merged?.map((line) => line.text)).toEqual(['SAMPLE', 'TAG_1'])
  })

  test('customers match the catalogue despite accents and misreads', () => {
    const customers = [{ name: 'CÔNG TY TNHH CÔNG NGHIỆP HÀI MỸ PHÚ THỌ' }, { name: 'SHIN JIN' }, { name: 'SHINWOO' }]
    expect(matchCustomer('CÔNG TY TNHH CÔNG NGHIẸP HAI MỸ PHÚTHỌ', customers)?.customer.name).toBe(customers[0]!.name)
    expect(matchCustomer('SHIN JIÑ', customers)).toMatchObject({ customer: { name: 'SHIN JIN' }, score: 1 })
    expect(matchCustomer('NIKE VIETNAM', customers)).toBeNull()
  })
})

describe('image clean-up and quality', () => {
  function page(width: number, height: number, draw: (x: number, y: number) => number) {
    const image = gray(width, height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data[y * width + x] = draw(x, y)
    return image
  }

  test('table lines are removed but text strokes stay', () => {
    // A ruling line across the top and a short "letter" stroke in the middle.
    const image = page(200, 60, (x, y) => (y === 5 || (x >= 90 && x <= 93 && y >= 20 && y <= 40) ? 20 : 230))
    expect(otsu(image)).toBeGreaterThanOrEqual(20)
    expect(otsu(image)).toBeLessThan(230)
    const clean = binarizeWithoutLines(image)
    expect(clean.data[5 * 200 + 50]).toBe(255)
    expect(clean.data[30 * 200 + 91]).toBe(0)
  })

  test('a zone is cut out and straightened', () => {
    const image = page(100, 100, (x) => (x < 50 ? 0 : 255))
    const zone = warpZone(image, (x, y) => [x, y], [40, 10, 60, 20], 2)
    expect([zone.width, zone.height]).toEqual([40, 20])
    expect(zone.data[0]).toBe(0)
    expect(zone.data[39]).toBe(255)
  })

  test('blurred, dark and tiny photos are flagged', () => {
    const sharp = page(800, 800, (x, y) => ((x >> 2) + (y >> 2)) % 2 === 0 ? 30 : 230)
    const flat = page(800, 800, () => 200)
    const dark = page(800, 800, (x, y) => (((x >> 2) + (y >> 2)) % 2 === 0 ? 5 : 50))
    expect(laplacianVariance(sharp)).toBeGreaterThan(laplacianVariance(flat))
    expect(assessQuality(sharp).issues).toEqual([])
    expect(assessQuality(flat).issues).toContain('blurry')
    expect(assessQuality(dark).issues).toContain('dark')
    expect(assessQuality(page(600, 400, (x) => (x % 4 < 2 ? 0 : 255))).issues).toContain('small')
  })
})

describe('product type from the item name', async () => {
  const { detectProductType } = await import('../src/lib/productType')
  const types = ['Woven Label', 'Print Label', 'Heat Transfer', 'Hangtag', 'Ruban Trắng', 'Satin Trắng', 'Sticker'].map((name) => ({
    name,
    isActive: true,
  }))
  const detect = (text: string) => detectProductType(text, types)?.name ?? null

  test.each([
    ['SAMPLE MR KIM 9-3_DUKE_HANG TAG_1', 'Hangtag'],
    ['WOVEN LABEL - DLS251124N_H-01500-HH_V4273', 'Woven Label'],
    ['ABC_PRINT LABEL_2', 'Print Label'],
    ['nhãn satin trắng 30mm', 'Satin Trắng'],
    ['RUBAN 20MM', 'Ruban Trắng'],
    ['HEAT TRANSFER LOGO', 'Heat Transfer'],
    ['hansen label_H-01211-HH_HELLY HANSEN_1', null],
    ['HANG TAG STICKER', null],
  ])('%s → %s', (text, expected) => {
    expect(detect(text)).toBe(expected)
  })
})
