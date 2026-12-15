import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Camera, ImageOff, ImageUp, LoaderCircle, Maximize, RotateCcw, ScanSearch, Search, TextSearch } from 'lucide-react'
import { useImageSearch, useImageSearchStatus, useProductList, type ProductListParams } from '../api/queries'
import type { CropRect, ImageSearchHit } from '../api/types'
import { CropBox } from '../components/CropBox'
import { ProductTile } from '../components/ProductTile'
import { prepareImage } from '../lib/image'
import { useDebouncedValue } from '../lib/hooks'
import { t } from '../lib/i18n'

type Mode = 'photo' | 'keyword'
const fullPicture: CropRect = { x: 0, y: 0, w: 1, h: 1 }
const keywordPageSize = 48

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const mode: Mode = searchParams.get('mode') === 'keyword' ? 'keyword' : 'photo'

  function chooseMode(next: Mode) {
    const params = new URLSearchParams(searchParams)
    params.set('mode', next)
    setSearchParams(params, { replace: true })
  }

  return (
    <section className="search-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('nav.search')}</h1>
          <p className="page-subtitle">{t('search.subtitle')}</p>
        </div>
      </div>

      <div className="segmented search-modes" role="group" aria-label={t('search.modes')}>
        <button type="button" aria-pressed={mode === 'photo'} onClick={() => chooseMode('photo')}>
          <ScanSearch aria-hidden="true" />
          {t('search.byPhoto')}
        </button>
        <button type="button" aria-pressed={mode === 'keyword'} onClick={() => chooseMode('keyword')}>
          <TextSearch aria-hidden="true" />
          {t('search.byKeyword')}
        </button>
      </div>

      {mode === 'photo' ? <PhotoSearch /> : <KeywordSearch />}
    </section>
  )
}

function KeywordSearch() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [draft, setDraft] = useState(searchParams.get('q') ?? '')
  const q = useDebouncedValue(draft.trim(), 300)

  useEffect(() => {
    const params = new URLSearchParams(searchParams)
    if (q) params.set('q', q)
    else params.delete('q')
    if (params.toString() !== searchParams.toString()) setSearchParams(params, { replace: true })
  }, [q, searchParams, setSearchParams])

  const params: ProductListParams = {
    q,
    page: 1,
    pageSize: keywordPageSize,
    sort: 'enteredAt',
    dir: 'desc',
    filters: {},
    duplicates: false,
    noPhoto: false,
    customer: null,
  }
  const list = useProductList(params, q.length > 0)

  return (
    <section aria-label={t('search.keywordSection')}>
      <label className="search-field search-big">
        <Search aria-hidden="true" />
        <span className="visually-hidden">{t('search.byKeyword')}</span>
        <input
          type="search"
          autoFocus
          placeholder={t('search.keywordPlaceholder')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>

      {!q && <p className="muted search-hint">{t('search.keywordHint')}</p>}
      {q && list.isPending && <p className="muted search-hint">{t('search.searching')}</p>}
      {list.error && <p className="form-error" role="alert">{list.error.message}</p>}
      {q && list.data && (
        <>
          <p className="muted search-hint" aria-live="polite">
            {list.data.total === 0
              ? t('search.noMatch')
              : t(list.data.total > keywordPageSize ? 'search.matchesMore' : 'search.matches', {
                  count: list.data.total.toLocaleString('vi-VN'),
                  shown: keywordPageSize,
                })}
          </p>
          <ul className="product-grid" aria-busy={list.isFetching}>
            {list.data.items.map((product) => (
              <li key={product.id}>
                <ProductTile product={product} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function PhotoSearch() {
  const status = useImageSearchStatus()
  const search = useImageSearch()
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null)
  const [crop, setCrop] = useState<CropRect>(fullPicture)
  const [preparing, setPreparing] = useState(false)

  useEffect(() => () => {
    if (picture) URL.revokeObjectURL(picture.url)
  }, [picture])

  async function choose(file: File | undefined) {
    if (!file) return
    setPreparing(true)
    try {
      // 1600 px is plenty to recognise a label and keeps the upload quick on wifi.
      const blob = await prepareImage(file, 1600)
      setPicture({ blob, url: URL.createObjectURL(blob) })
      setCrop(fullPicture)
      search.reset()
      search.mutate({ file: blob, crop: null })
    } finally {
      setPreparing(false)
    }
  }

  function run() {
    if (!picture) return
    const whole = crop.x <= 0.001 && crop.y <= 0.001 && crop.w >= 0.999 && crop.h >= 0.999
    search.mutate({ file: picture.blob, crop: whole ? null : crop })
  }

  const s = status.data
  const busy = preparing || search.isPending
  const results = search.data?.results ?? []

  return (
    <section aria-label={t('search.photoSection')}>
      {s && !s.available && (
        <p className="notice warn" role="status">
          {t('search.unavailable')}
        </p>
      )}
      {s?.available && s.indexing && (
        <div className="notice" role="status">
          <span>
            {t('search.indexingBefore')} <strong>{s.indexed.toLocaleString('vi-VN')}</strong>{' '}
            {t('search.indexingAfter', { total: s.total.toLocaleString('vi-VN') })}
          </span>
          <progress max={Math.max(1, s.total)} value={s.indexed} aria-label={t('search.indexingProgress')} />
        </div>
      )}

      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />
      <input ref={gallery} type="file" accept="image/*" hidden data-testid="search-file" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = '' }} />

      {!picture ? (
        <div className="search-picker">
          <ScanSearch className="search-picker-icon" aria-hidden="true" />
          <p>
            {t('search.pickerHint')}
          </p>
          <div className="search-picker-actions">
            <button type="button" className="button primary" onClick={() => camera.current?.click()} disabled={busy}>
              <Camera aria-hidden="true" />
              {t('search.takePhoto')}
            </button>
            <button type="button" className="button" onClick={() => gallery.current?.click()} disabled={busy}>
              <ImageUp aria-hidden="true" />
              {t('search.choosePhoto')}
            </button>
          </div>
        </div>
      ) : (
        <div className="search-workspace">
          <div className="search-preview">
            <CropBox src={picture.url} crop={crop} onChange={setCrop} />
            <p className="muted crop-hint">{t('search.cropHint')}</p>
            <div className="search-preview-actions">
              <button type="button" className="button primary" onClick={run} disabled={busy}>
                {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <ScanSearch aria-hidden="true" />}
                {search.data ? t('search.again') : t('search.findSimilar')}
              </button>
              <button type="button" className="button" onClick={() => setCrop(fullPicture)} disabled={busy}>
                <Maximize aria-hidden="true" />
                {t('search.wholePicture')}
              </button>
              <button type="button" className="button ghost" onClick={() => camera.current?.click()} disabled={busy}>
                <RotateCcw aria-hidden="true" />
                {t('search.anotherPhoto')}
              </button>
              <button type="button" className="button ghost" onClick={() => gallery.current?.click()} disabled={busy}>
                <ImageUp aria-hidden="true" />
                {t('search.chooseAnother')}
              </button>
            </div>
          </div>

          <div className="search-results" aria-live="polite" aria-busy={busy}>
            {busy && <p className="muted search-hint">{t('search.comparing')}</p>}
            {search.error && <p className="form-error" role="alert">{search.error.message}</p>}
            {!busy && search.data && results.length === 0 && (
              <div className="empty">
                <ImageOff aria-hidden="true" />
                <p>{t('search.noResults')}</p>
              </div>
            )}
            {!busy && results.length > 0 && (
              <>
                <p className="muted search-hint">
                  {t('search.resultsHint', { count: results.length })}
                </p>
                {results[0]!.score < confidentScore && (
                  <p className="notice warn" role="status">
                    {t('search.unsure')}
                  </p>
                )}
                <ol className="product-grid match-grid">
                  {results.map((hit, index) => (
                    <li key={hit.productId}>
                      <MatchTile hit={hit} rank={index + 1} />
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * Similarity as a rough percentage. Measured on the real library: when the first result is the right
 * item its score is usually 0.82–0.94; a wrong first result is usually 0.56–0.88. So 0.6 → 0 %, 0.95 → 100 %.
 */
export function similarityPercent(score: number): number {
  return Math.round(Math.min(1, Math.max(0, (score - 0.6) / 0.35)) * 100)
}

/** Below this the best match is often not the right item. */
const confidentScore = 0.85

function MatchTile({ hit, rank }: { hit: ImageSearchHit; rank: number }) {
  const [failed, setFailed] = useState(false)
  const percent = similarityPercent(hit.score)
  return (
    <Link to={`/products/${hit.productId}`} className="product-tile">
      <span className="tile-photo">
        {failed ? (
          <span className="thumb thumb-empty" style={{ width: '100%', height: '100%' }} role="img" aria-label={t('search.thumbFailed')}>
            <ImageOff aria-hidden="true" />
          </span>
        ) : (
          <img className="thumb" src={hit.thumbUrl} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
        )}
        <span className="badge rank">#{rank}</span>
        <span className={`badge match ${percent >= 75 ? 'high' : percent >= 45 ? 'mid' : 'low'}`}>{t('search.similarity', { percent })}</span>
      </span>
      <span className="tile-body">
        <span className="tile-title code">{hit.mCode ?? t('tile.noMCode')}</span>
        <span className="tile-sub">{hit.customerName ?? hit.itemName ?? '—'}</span>
        <span className="tile-meta">
          {hit.itemCode && <span className="badge neutral">{hit.itemCode}</span>}
          {hit.productType && <span className="badge accent">{hit.productType}</span>}
        </span>
      </span>
    </Link>
  )
}
