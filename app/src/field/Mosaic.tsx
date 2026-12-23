import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Warning } from '@phosphor-icons/react'
import { isSuspect } from '../data/client'
import type { Asset } from '../types'
import { assetKind } from './kind'

type Density = 'compact' | 'wide' | 'strip'

interface MosaicProps {
  assets: Asset[]
  selectedId: string | null
  onSelect: (assetId: string) => void
  onHover: (assetId: string | null) => void
  /** compact: the side window. wide: the Library page. strip: a cluster row. */
  density?: Density
  /** References picked for a batch change. Given with onToggleSelect, tiles
      can be picked: every click while selecting, or Ctrl/Cmd/Shift-click. */
  selection?: ReadonlySet<string>
  selecting?: boolean
  onToggleSelect?: (assetId: string, range: boolean) => void
}

/** Target column width and gap per density; the column count follows the width. */
const DENSITY: Record<Density, { column: number; gap: number; max: number }> = {
  compact: { column: 120, gap: 6, max: 5 },
  wide: { column: 230, gap: 14, max: 8 },
  strip: { column: 150, gap: 8, max: 10 },
}

/** Tiles mounted in the first frame. The rest follow in idle slices, so a
 *  large library opens its page at once instead of after every tile mounts.
 *  The masonry places tiles greedily in order, so a growing prefix never
 *  moves a tile that is already on screen. */
const FIRST_SLICE = 150
const NEXT_SLICE = 200

/** Ratios used when a reference has no stored size, so the masonry keeps a
 *  rhythm instead of reading as a uniform grid. Stable per id. */
const FALLBACK_RATIOS = [4 / 5, 3 / 4, 1, 2 / 3, 4 / 3, 3 / 2, 5 / 7]

function hash(text: string): number {
  let value = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 16777619)
  }
  return value >>> 0
}

/** Width / height. Real dimensions win; extreme panoramas and slivers are clamped. */
export function tileRatio(asset: Asset): number {
  if (asset.width && asset.height) {
    return Math.min(2.2, Math.max(0.45, asset.width / asset.height))
  }
  return FALLBACK_RATIOS[hash(asset.id) % FALLBACK_RATIOS.length]
}

/**
 * The reference mosaic, Cosmos-style: a measured masonry. Each tile goes into
 * the currently shortest column, so reading order runs across the rows (the
 * first results sit along the top) rather than down the first column as CSS
 * columns would. Tiles keep their aspect ratio before the image loads, so
 * nothing shifts as thumbnails arrive.
 */
export function Mosaic({
  assets,
  selectedId,
  onSelect,
  onHover,
  density = 'compact',
  selection,
  selecting = false,
  onToggleSelect,
}: MosaicProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const spec = DENSITY[density]

  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    const measure = () => setWidth(host.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  // Start each new list with the first slice, then grow it while idle.
  const [shown, setShown] = useState(FIRST_SLICE)
  const [shownFor, setShownFor] = useState(assets)
  if (shownFor !== assets) {
    setShownFor(assets)
    setShown(FIRST_SLICE)
  }
  useEffect(() => {
    if (shown >= assets.length) return
    const grow = () => setShown((count) => count + NEXT_SLICE)
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(grow, { timeout: 120 })
      return () => window.cancelIdleCallback(handle)
    }
    const handle = window.setTimeout(grow, 16)
    return () => window.clearTimeout(handle)
  }, [shown, assets.length])

  const columnCount = Math.max(
    2,
    Math.min(spec.max, Math.floor((width + spec.gap) / (spec.column + spec.gap)) || 2),
  )

  const columns = useMemo(() => {
    const lanes: Asset[][] = Array.from({ length: columnCount }, () => [])
    const heights = new Array<number>(columnCount).fill(0)
    for (const asset of assets.slice(0, shown)) {
      let shortest = 0
      for (let lane = 1; lane < columnCount; lane += 1) {
        if (heights[lane] < heights[shortest] - 0.001) shortest = lane
      }
      lanes[shortest].push(asset)
      heights[shortest] += 1 / tileRatio(asset)
    }
    return lanes
  }, [assets, columnCount, shown])

  return (
    <div
      ref={hostRef}
      className={`fld-grid fld-grid--${density}`}
      role="list"
      style={{ ['--mosaic-gap' as string]: `${spec.gap}px` }}
    >
      {columns.map((lane, laneIndex) => (
        <div className="fld-grid-col" key={laneIndex}>
          {lane.map((asset) => (
            <Tile
              key={asset.id}
              asset={asset}
              selected={asset.id === selectedId}
              onSelect={onSelect}
              onHover={onHover}
              checked={onToggleSelect ? (selection?.has(asset.id) ?? false) : undefined}
              selecting={selecting}
              onToggleSelect={onToggleSelect}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

function Tile({
  asset,
  selected,
  onSelect,
  onHover,
  checked,
  selecting,
  onToggleSelect,
}: {
  asset: Asset
  selected: boolean
  onSelect: (assetId: string) => void
  onHover: (assetId: string | null) => void
  /** Undefined where tiles can't be picked. */
  checked?: boolean
  selecting: boolean
  onToggleSelect?: (assetId: string, range: boolean) => void
}) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>(
    asset.thumbnail ? 'loading' : 'failed',
  )
  const suspect = isSuspect(asset)
  const initial = asset.label.trim().charAt(0).toUpperCase() || '·'
  return (
    <button
      type="button"
      role="listitem"
      className={`fld-tile${selected ? ' is-selected' : ''}${state === 'failed' ? ' is-fallback' : ''}${state === 'loaded' ? ' is-loaded' : ''}${checked ? ' is-checked' : ''}`}
      data-kind={assetKind(asset)}
      data-asset-id={asset.id}
      style={{ aspectRatio: String(tileRatio(asset)) }}
      aria-pressed={selecting ? checked : undefined}
      onClick={(event) => {
        if (onToggleSelect && (selecting || event.ctrlKey || event.metaKey || event.shiftKey)) {
          event.preventDefault()
          onToggleSelect(asset.id, event.shiftKey)
          return
        }
        onSelect(asset.id)
      }}
      onMouseEnter={() => onHover(asset.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(asset.id)}
      onBlur={() => onHover(null)}
      aria-label={suspect ? `${asset.label}, capture looks broken` : asset.label}
      title={suspect ? `${asset.label} · Capture looks broken, not used in answers` : asset.label}
    >
      <span className="fld-tile-fallback" aria-hidden="true">
        {initial}
      </span>
      {asset.thumbnail && state !== 'failed' ? (
        <img
          src={asset.thumbnail}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setState('loaded')}
          onError={() => setState('failed')}
        />
      ) : null}
      <span className="fld-tile-label" aria-hidden="true">
        {asset.label}
      </span>
      {suspect ? (
        <span className="fld-tile-suspect" aria-hidden="true">
          <Warning size={12} weight="bold" />
        </span>
      ) : null}
      {selecting ? (
        <span className="fld-tile-check" aria-hidden="true">
          {checked ? <Check size={12} weight="bold" /> : null}
        </span>
      ) : null}
    </button>
  )
}
