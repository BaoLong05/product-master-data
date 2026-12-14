// Small image toolkit for the OCR pipeline. Works on 8-bit greyscale rasters so it runs the
// same in the browser and in unit tests, without OpenCV.

export type Gray = { width: number; height: number; data: Uint8ClampedArray }

export function gray(width: number, height: number): Gray {
  return { width, height, data: new Uint8ClampedArray(width * height) }
}

/** Luma of an RGBA buffer (ImageData). */
export function fromRgba(rgba: Uint8ClampedArray, width: number, height: number): Gray {
  const out = gray(width, height)
  for (let i = 0, j = 0; j < out.data.length; i += 4, j++) {
    out.data[j] = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8
  }
  return out
}

/** Area-average downscale (scale ≤ 1). */
export function downscale(src: Gray, scale: number): Gray {
  if (scale >= 1) return src
  const width = Math.max(1, Math.round(src.width * scale))
  const height = Math.max(1, Math.round(src.height * scale))
  const out = gray(width, height)
  const fx = src.width / width
  const fy = src.height / height
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy)
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy))
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx)
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx))
      let sum = 0
      for (let yy = y0; yy < y1; yy++) {
        const row = yy * src.width
        for (let xx = x0; xx < x1; xx++) sum += src.data[row + xx]!
      }
      out.data[y * width + x] = sum / ((y1 - y0) * (x1 - x0))
    }
  }
  return out
}

/** Bilinear sample with edge clamping. */
function sample(src: Gray, x: number, y: number): number {
  const cx = Math.min(Math.max(x, 0), src.width - 1)
  const cy = Math.min(Math.max(y, 0), src.height - 1)
  const x0 = Math.floor(cx)
  const y0 = Math.floor(cy)
  const x1 = Math.min(x0 + 1, src.width - 1)
  const y1 = Math.min(y0 + 1, src.height - 1)
  const ax = cx - x0
  const ay = cy - y0
  const d = src.data
  const top = d[y0 * src.width + x0]! * (1 - ax) + d[y0 * src.width + x1]! * ax
  const bottom = d[y1 * src.width + x0]! * (1 - ax) + d[y1 * src.width + x1]! * ax
  return top * (1 - ay) + bottom * ay
}

/**
 * Cut a rectangle given in template coordinates out of the photo and straighten it.
 * `map` sends a template point to the photo; the output is `scale` times the zone size.
 */
export function warpZone(
  src: Gray,
  map: (x: number, y: number) => [number, number],
  zone: readonly [number, number, number, number],
  scale: number,
): Gray {
  const [zx0, zy0, zx1, zy1] = zone
  const width = Math.round((zx1 - zx0) * scale)
  const height = Math.round((zy1 - zy0) * scale)
  const out = gray(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [px, py] = map(zx0 + (x + 0.5) / scale, zy0 + (y + 0.5) / scale)
      out.data[y * width + x] = sample(src, px, py)
    }
  }
  return out
}

/** Running box blur along rows then columns (radius r), using integral sums. */
function boxBlur(src: Gray, r: number): Float32Array {
  const { width, height, data } = src
  const tmp = new Float32Array(width * height)
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    let acc = 0
    const row = y * width
    for (let x = -r; x <= r; x++) acc += data[row + Math.min(Math.max(x, 0), width - 1)]!
    for (let x = 0; x < width; x++) {
      tmp[row + x] = acc / (2 * r + 1)
      acc += data[row + Math.min(x + r + 1, width - 1)]! - data[row + Math.max(x - r, 0)]!
    }
  }
  for (let x = 0; x < width; x++) {
    let acc = 0
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(Math.max(y, 0), height - 1) * width + x]!
    for (let y = 0; y < height; y++) {
      out[y * width + x] = acc / (2 * r + 1)
      acc += tmp[Math.min(y + r + 1, height - 1) * width + x]! - tmp[Math.max(y - r, 0) * width + x]!
    }
  }
  return out
}

/** Even out uneven lighting and shadows: divide by the blurred background. */
export function flatten(src: Gray, radius = 24): Gray {
  const blurred = boxBlur(src, radius)
  const twice = boxBlur({ ...src, data: Uint8ClampedArray.from(blurred) }, radius)
  const out = gray(src.width, src.height)
  for (let i = 0; i < out.data.length; i++) out.data[i] = (src.data[i]! / (twice[i]! + 1)) * 235
  return out
}

export function otsu(src: Gray): number {
  const histogram = Array.from({ length: 256 }, () => 0)
  for (const value of src.data) histogram[value]!++
  const total = src.data.length
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * histogram[i]!
  let sumBackground = 0
  let weightBackground = 0
  let best = 0
  let threshold = 127
  for (let t = 0; t < 256; t++) {
    weightBackground += histogram[t]!
    if (weightBackground === 0) continue
    const weightForeground = total - weightBackground
    if (weightForeground === 0) break
    sumBackground += t * histogram[t]!
    const meanBackground = sumBackground / weightBackground
    const meanForeground = (sum - sumBackground) / weightForeground
    const between = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2
    if (between > best) {
      best = between
      threshold = t
    }
  }
  return threshold
}

/**
 * Black-on-white binary image with the table's ruling lines removed: horizontal runs of ink
 * longer than a third of the width and vertical runs longer than 60% of the height.
 */
export function binarizeWithoutLines(src: Gray): Gray {
  const { width, height } = src
  const threshold = otsu(src)
  const ink = new Uint8Array(width * height)
  for (let i = 0; i < ink.length; i++) ink[i] = src.data[i]! <= threshold ? 1 : 0
  const line = new Uint8Array(width * height)
  const minRow = Math.max(40, Math.floor(width / 3))
  for (let y = 0; y < height; y++) {
    let start = -1
    for (let x = 0; x <= width; x++) {
      const on = x < width && ink[y * width + x] === 1
      if (on && start < 0) start = x
      if (!on && start >= 0) {
        if (x - start >= minRow) line.fill(1, y * width + start, y * width + x)
        start = -1
      }
    }
  }
  const minColumn = Math.max(30, Math.floor(height * 0.6))
  for (let x = 0; x < width; x++) {
    let start = -1
    for (let y = 0; y <= height; y++) {
      const on = y < height && ink[y * width + x] === 1
      if (on && start < 0) start = y
      if (!on && start >= 0) {
        if (y - start >= minColumn) for (let yy = start; yy < y; yy++) line[yy * width + x] = 1
        start = -1
      }
    }
  }
  const out = gray(width, height)
  for (let i = 0; i < out.data.length; i++) out.data[i] = ink[i] && !line[i] ? 0 : 255
  return out
}

/** Variance of the 4-neighbour Laplacian: low values mean a blurred photo. */
export function laplacianVariance(src: Gray): number {
  const { width, height, data } = src
  let sum = 0
  let sumSquares = 0
  let count = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const value = data[i - 1]! + data[i + 1]! + data[i - width]! + data[i + width]! - 4 * data[i]!
      sum += value
      sumSquares += value * value
      count++
    }
  }
  if (count === 0) return 0
  const mean = sum / count
  return sumSquares / count - mean * mean
}

export function percentile(src: Gray, p: number): number {
  const histogram = Array.from({ length: 256 }, () => 0)
  for (const value of src.data) histogram[value]!++
  const target = src.data.length * p
  let seen = 0
  for (let i = 0; i < 256; i++) {
    seen += histogram[i]!
    if (seen >= target) return i
  }
  return 255
}
