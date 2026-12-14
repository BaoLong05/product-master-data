import { ransacHomography, type Homography, type Match } from './homography'
import type { OrderTemplate } from './templates'

/** At least this many printed labels must line up before a photo counts as a known form. */
export const minimumLabels = 10

export type PageWord = { key: string; x: number; y: number }

/**
 * Which form the photo shows and how it maps onto the reference photo of that form.
 * Every label found on the page is a candidate match; RANSAC keeps the consistent ones.
 */
export function fitsTemplate(
  forms: readonly OrderTemplate[],
  words: readonly PageWord[],
  diagonal: number,
): { template: OrderTemplate; h: Homography; labels: number } | null {
  let best: { template: OrderTemplate; h: Homography; labels: number } | null = null
  for (const template of forms) {
    const matches: Match[] = []
    template.anchors.forEach(([key, x, y], index) => {
      for (const word of words) if (word.key === key) matches.push({ from: [x, y], to: [word.x, word.y], key: String(index) })
    })
    const fit = ransacHomography(matches, diagonal * 0.012)
    if (fit && (!best || fit.inliers > best.labels)) best = { template, h: fit.h, labels: fit.inliers }
  }
  return best && best.labels >= minimumLabels ? best : null
}
