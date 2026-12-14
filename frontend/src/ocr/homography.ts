// Projective mapping between the reference template and a photo, fitted with RANSAC on
// printed labels that were found in both.

export type Point = readonly [number, number]
export type Homography = readonly number[] // 9 values, row-major, h[8] = 1

/** Solve A·x = b (n×n) by Gaussian elimination with partial pivoting; null when singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null
    ;[m[col], m[pivot]] = [m[pivot]!, m[col]!]
    for (let row = 0; row < n; row++) {
      if (row === col) continue
      const factor = m[row]![col]! / m[col]![col]!
      for (let k = col; k <= n; k++) m[row]![k]! -= factor * m[col]![k]!
    }
  }
  return m.map((row, i) => row[n]! / row[i]!)
}

/** Least-squares fit (exact for 4 points) of a homography sending `from` to `to`. */
export function fitHomography(from: readonly Point[], to: readonly Point[]): Homography | null {
  if (from.length < 4) return null
  // Normalise both point sets for numerical stability.
  const norm = (points: readonly Point[]) => {
    const cx = points.reduce((s, p) => s + p[0], 0) / points.length
    const cy = points.reduce((s, p) => s + p[1], 0) / points.length
    const spread = points.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / points.length || 1
    const k = Math.SQRT2 / spread
    return { cx, cy, k, points: points.map(([x, y]) => [(x - cx) * k, (y - cy) * k] as const) }
  }
  const a = norm(from)
  const b = norm(to)
  const ata = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => 0))
  const atb = Array.from({ length: 8 }, () => 0)
  const add = (row: number[], value: number) => {
    for (let i = 0; i < 8; i++) {
      atb[i]! += row[i]! * value
      for (let j = 0; j < 8; j++) ata[i]![j]! += row[i]! * row[j]!
    }
  }
  a.points.forEach(([x, y], i) => {
    const [u, v] = b.points[i]!
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u)
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v)
  })
  const h = solve(ata, atb)
  if (!h) return null
  // Undo the normalisation: H = Tb⁻¹ · Hn · Ta
  const hn = [...h, 1]
  const ta = [a.k, 0, -a.k * a.cx, 0, a.k, -a.k * a.cy, 0, 0, 1]
  const tbInv = [1 / b.k, 0, b.cx, 0, 1 / b.k, b.cy, 0, 0, 1]
  const full = multiply(tbInv, multiply(hn, ta))
  const scale = full[8]!
  if (Math.abs(scale) < 1e-12) return null
  return full.map((value) => value / scale)
}

function multiply(p: readonly number[], q: readonly number[]): number[] {
  const out = Array.from({ length: 9 }, () => 0)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c]! += p[r * 3 + k]! * q[k * 3 + c]!
  return out
}

export function project(h: Homography, x: number, y: number): [number, number] {
  const w = h[6]! * x + h[7]! * y + h[8]!
  return [(h[0]! * x + h[1]! * y + h[2]!) / w, (h[3]! * x + h[4]! * y + h[5]!) / w]
}

export type Match = { from: Point; to: Point; key: string }

/** Deterministic pseudo-random numbers so results are reproducible. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/**
 * RANSAC over candidate matches (a label may match several words). Counts each template
 * label once, so repeated words cannot inflate the score.
 */
export function ransacHomography(
  matches: readonly Match[],
  tolerance: number,
  iterations = 800,
): { h: Homography; inliers: number } | null {
  if (matches.length < 4) return null
  const next = random(matches.length * 7919)
  let best: { h: Homography; inliers: Match[] } | null = null
  const inliersOf = (h: Homography) => {
    const used = new Set<string>()
    const keep: Match[] = []
    for (const match of matches) {
      const [x, y] = project(h, match.from[0], match.from[1])
      if (Math.hypot(x - match.to[0], y - match.to[1]) <= tolerance && !used.has(match.key)) {
        used.add(match.key)
        keep.push(match)
      }
    }
    return keep
  }
  for (let i = 0; i < iterations; i++) {
    const pick = new Set<number>()
    while (pick.size < 4) pick.add(Math.floor(next() * matches.length))
    const sample = [...pick].map((index) => matches[index]!)
    if (new Set(sample.map((m) => m.key)).size < 4) continue
    const h = fitHomography(sample.map((m) => m.from), sample.map((m) => m.to))
    if (!h || !plausible(h)) continue
    const inliers = inliersOf(h)
    if (!best || inliers.length > best.inliers.length) best = { h, inliers }
  }
  if (!best) return null
  const refined = fitHomography(best.inliers.map((m) => m.from), best.inliers.map((m) => m.to))
  const h = refined && plausible(refined) ? refined : best.h
  return { h, inliers: inliersOf(h).length }
}

/** Reject degenerate fits (mirror images, extreme perspective). */
function plausible(h: Homography): boolean {
  const det = h[0]! * h[4]! - h[1]! * h[3]!
  return det > 0 && Math.abs(h[6]!) < 0.01 && Math.abs(h[7]!) < 0.01
}
