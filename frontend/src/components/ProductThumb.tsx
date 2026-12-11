import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import type { Product } from '../api/types'
import { driveImageUrl } from '../lib/drive'

/**
 * Preview: the sample photo first, then the order photo, then an imported photo, and finally
 * (temporarily, until old photos are copied to the server) the picture linked on Google Drive.
 * `fill` makes it cover its container (grid tiles); otherwise it is a `size` px square.
 */
export function ProductThumb({ product, size = 56, fill = false }: { product: Product; size?: number; fill?: boolean }) {
  const [failed, setFailed] = useState(false)
  const photo = product.photos.sample ?? product.photos.order ?? product.photos.legacy[0] ?? null
  const source = photo?.thumbUrl ?? driveImageUrl(product.legacyPicUrl, fill ? 480 : 240)
  const box = fill ? undefined : { width: size, height: size }

  if (source && !failed) {
    return (
      <img
        className="thumb"
        src={source}
        alt=""
        style={box}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <span className="thumb thumb-empty" style={box ?? { width: '100%', height: '100%' }} aria-label="Chưa có ảnh" role="img">
      <ImageOff aria-hidden="true" />
    </span>
  )
}
