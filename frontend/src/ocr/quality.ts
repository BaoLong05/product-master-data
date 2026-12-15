// Quick checks on a photo before reading it, so a bad photo is retaken on the spot.

import { downscale, laplacianVariance, percentile, type Gray } from './raster'
import { t } from '../lib/i18n'

export type QualityIssue = 'small' | 'blurry' | 'dark'

export type Quality = {
  issues: QualityIssue[]
  metrics: { shortSide: number; sharpness: number; paper: number }
}

/** What to do about each issue, in the current language. */
export function qualityMessage(issue: QualityIssue): string {
  return t(`ocr.quality.${issue}`)
}

/** Thresholds tuned on the reference photos and degraded copies of them. */
export function assessQuality(photo: Gray): Quality {
  const shortSide = Math.min(photo.width, photo.height)
  const view = downscale(photo, Math.min(1, 1000 / Math.max(photo.width, photo.height)))
  const sharpness = laplacianVariance(view)
  // The paper is the brightest large area; its 90th percentile tells how well lit it is.
  const paper = percentile(view, 0.9)
  const issues: QualityIssue[] = []
  if (shortSide < 720) issues.push('small')
  if (sharpness < 150) issues.push('blurry')
  if (paper < 70) issues.push('dark')
  return { issues, metrics: { shortSide, sharpness: Math.round(sharpness), paper } }
}
