import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  CopySimple,
  Info,
  MagnifyingGlass,
  Minus,
  Plus,
  Trash,
} from '@phosphor-icons/react'
import { isSuspect, type AssetDetails } from '../data/client'
import type { Asset, AssetAnalysis, AssetFact, FacetName, ReviewItem } from '../types'
import { KIND_LABEL } from './kinds'
import { NoteField, TitleField } from './OwnFields'
import { TagEditor, type TagChange } from './TagEditor'
import './AssetDetail.css'

export interface AssetDetailProps {
  asset: Asset
  onClose: () => void
  /** Take this reference out of the library. */
  onDelete: () => void
  onFindSimilar: (assetId: string) => void
  /** Let a capture that looks broken count in answers. */
  onApproveCapture: () => void
  /** Its tags that wait for a decision. */
  claims: ReviewItem[]
  onJudge: (item: ReviewItem, verdict: 'accepted' | 'rejected') => Promise<string | null>
  /** Save the title or note. */
  onSave: (assetId: string, details: AssetDetails) => Promise<string | null>
  /** Adds or removes one tag. Resolves with null once saved, or the reason it wasn't. */
  onEditTags: (assetId: string, facet: FacetName, change: TagChange) => Promise<string | null>
  /** Step through the list the reference was opened from. */
  onPrev?: () => void
  onNext?: () => void
  /** Where this reference sits in that list, such as "12 of 120". */
  position?: string
  /** Bump to put the cursor in the tag box. */
  focusTagsKey?: number
  /** Reverse the last change; resolves with the reason it couldn't. */
  onUndoTags?: () => Promise<string | null>
  /** True only for the dev fixture. Real records never show fixture copy. */
  isFixture?: boolean
  /** The recorded agent run. Undefined while loading, null if it could not load. */
  analysis?: AssetAnalysis | null
}

const STATUS_LABEL: Record<NonNullable<Asset['status']>, string> = {
  new: 'New',
  enriched: 'Enriched',
  review: 'Review',
  failed: 'Failed',
}

function sentenceList(summary: string): string[] {
  return (
    summary
      .match(/[^.!?]+[.!?]+/g)
      ?.map((sentence) => sentence.trim())
      .filter(Boolean) ?? []
  )
}

function buildDescription(asset: Asset): string {
  const sentences = sentenceList(asset.summary)
  const base = sentences.slice(0, 2).join(' ') || asset.summary.trim()
  const record = `The record places it in ${asset.regionName} with ${asset.sourceCount} ${
    asset.sourceCount === 1 ? 'source' : 'sources'
  } on record.`
  return `${base} ${record}`.trim()
}

type FactRow = { label: string; value: string }

function factsByName(asset: Asset): Map<string, AssetFact[]> {
  const map = new Map<string, AssetFact[]>()
  for (const fact of asset.facts ?? []) {
    const list = map.get(fact.name)
    if (list) list.push(fact)
    else map.set(fact.name, [fact])
  }
  return map
}

function buildFactRows(asset: Asset): FactRow[] {
  const map = factsByName(asset)
  const first = (name: string) => map.get(name)?.[0]?.value
  const rows: FactRow[] = []
  const push = (label: string, value?: string) => {
    if (value) rows.push({ label, value })
  }

  push('Family', first('family'))
  push('Weight', first('weight_class'))
  push('Width', first('width_class'))
  push('Glyphs', first('glyph_count'))

  const width = first('width')
  const height = first('height')
  if (width && height) push('Pixels', `${width} × ${height}`)
  push('dHash', first('dhash'))

  const chars = first('text_chars')
  if (chars) push('Text', `${chars} chars · ${first('text_words') ?? '0'} words`)
  const page = first('page_number')
  if (page) push('Page', `${page} of ${first('page_count') ?? '?'}`)
  push('H1', first('h1'))
  push('H1 type', first('h1_font_family'))
  const h1Size = first('h1_font_size')
  const h1Weight = first('h1_font_weight')
  if (h1Size || h1Weight) {
    push('H1 size', [h1Size, h1Weight ? `weight ${h1Weight}` : ''].filter(Boolean).join(' · '))
  }
  push('Meta description', first('meta_description'))
  push('Screenshot frames', first('screenshot_frames'))
  return rows
}

function buildPalette(asset: Asset): { hex: string; share: number }[] {
  const map = factsByName(asset)
  const hexes = map.get('palette_hex') ?? []
  const shares = map.get('palette_share') ?? []
  return hexes.map((fact, index) => ({
    hex: fact.value,
    share: Number(shares[index]?.value ?? 0),
  }))
}

function formatLatency(ms: number | null): string {
  if (ms === null) return 'Not recorded'
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function formatRunDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function fixtureWebUrl(asset: Asset): string | undefined {
  if (asset.kind !== 'web') return undefined
  const source = asset.sources[0]
  if (!source) return 'https://example.com'
  if (source.uri) return source.uri
  const path = source.collection
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `https://${source.host}${path ? `/${path}` : ''}`
}

const OPENER_WINDOW_MS = 1500
const lastFocus: { element: HTMLElement | null; at: number } = { element: null, at: 0 }
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (event) => {
      if (!(event.target instanceof HTMLElement)) return
      lastFocus.element = event.target
      lastFocus.at = performance.now()
    },
    true,
  )
}

/** Put focus back where the reader was before a reference opened (A-010):
 *  the opener if it is still mounted, else the row or tile that replaced it,
 *  else the panel search box, so keyboard position is never lost to the page. */
function restoreFocus(previous: HTMLElement | null, assetId: string | null, className: string | null) {
  const attempt = (triesLeft: number) => {
    if (previous?.isConnected) {
      previous.focus()
      return
    }
    if (assetId) {
      const selector = `[data-asset-id="${CSS.escape(assetId)}"]`
      const matches = [...document.querySelectorAll<HTMLElement>(selector)]
      const twin = matches.find((el) => className && el.classList.contains(className)) ?? matches[0]
      if (twin) {
        twin.focus()
        return
      }
      // A lazily laid out page can mount its tiles a frame later.
      if (triesLeft > 0) {
        requestAnimationFrame(() => attempt(triesLeft - 1))
        return
      }
    }
    const active = document.activeElement
    if (active && active !== document.body) return
    // Deleted while approving: the next reference takes the keys.
    const next =
      document.querySelector<HTMLElement>('.review-stage') ??
      document.querySelector<HTMLElement>('.fld-nav-search input')
    next?.focus()
  }
  attempt(2)
}

/** Stored addresses can come from a captured page, so only web ones are links.
    Anything else (a local path, another app's scheme) is shown as text. */
function WebLink({ url }: { url: string }) {
  return /^https?:\/\//i.test(url) ? (
    <a className="asset-link" href={url} target="_blank" rel="noreferrer">
      {url}
    </a>
  ) : (
    <span>{url}</span>
  )
}

export function AssetDetail({
  asset,
  onClose,
  onDelete,
  onFindSimilar,
  onApproveCapture,
  claims,
  onJudge,
  onSave,
  onEditTags,
  onPrev,
  onNext,
  position,
  focusTagsKey,
  onUndoTags,
  isFixture = false,
  analysis,
}: AssetDetailProps) {
  const description = useMemo(() => buildDescription(asset), [asset])
  const factMap = useMemo(() => factsByName(asset), [asset])
  const firstFact = (name: string) => factMap.get(name)?.[0]?.value
  const factRows = useMemo(() => buildFactRows(asset), [asset])
  const palette = useMemo(() => buildPalette(asset), [asset])
  const capture = asset.capture ?? null
  const webUrl = useMemo(() => {
    if (isFixture) return fixtureWebUrl(asset)
    if (asset.kind === 'website_screenshot') {
      return (
        asset.capture?.canonical_url ??
        factMap.get('source_url')?.[0]?.value ??
        asset.sources[0]?.uri
      )
    }
    if (asset.kind === 'web') {
      return asset.sources[0]?.uri ?? factMap.get('source_url')?.[0]?.value
    }
    return undefined
  }, [asset, isFixture, factMap])
  const webHost = useMemo(() => {
    if (webUrl) {
      try {
        return new URL(webUrl).hostname
      } catch {
        // A malformed stored URL still falls through to the recorded host.
      }
    }
    return asset.sources[0]?.host ?? 'web'
  }, [asset.sources, webUrl])

  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [announcement, setAnnouncement] = useState('')

  const closeRef = useRef<HTMLButtonElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const openerRef = useRef<{ assetId: string | null; className: string | null } | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)
  const announceTimer = useRef<number | null>(null)

  const primarySource = asset.sources[0]
  const licenseSource = asset.sources.find((source) => source.license)
  const license = licenseSource?.license ?? null
  const licenseUrl = firstFact('license_url')
  const rights = asset.rights ?? (capture?.rights as Asset['rights'] | undefined) ?? null
  const plate = String(asset.index + 1).padStart(3, '0')
  const latency = `${(1.2 + ((asset.seed >>> 5) % 19) / 10).toFixed(1)} s`
  const run = analysis?.run
  const sourceLine = primarySource
    ? `${primarySource.name} · ${primarySource.host} / ${primarySource.collection}`
    : 'No source on record'
  const canonicalUrl = capture?.canonical_url ?? firstFact('canonical')
  const sourceUrl = firstFact('source_url') ?? primarySource?.uri
  const captureQuality = firstFact('capture_quality')
  const captureCompleteness = firstFact('capture_completeness')
  const captureRobots = capture?.robots
  const sourceEntries = asset.sources.map((source, index) => ({ source, key: `${source.host}:${source.collection}:${index}` }))

  useEffect(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setAnnouncement('')
  }, [asset.id])

  useEffect(() => {
    // Development mode mounts this twice; the opener is recorded only once, before
    // focus moves into the view.
    if (!openerRef.current) {
      // Opening swaps out the page in the same render, so by now the opener has
      // usually been removed and focus has fallen to the body. Use the element
      // that held focus just before, if that was moments ago.
      const active = document.activeElement
      const previous =
        active instanceof HTMLElement && active !== document.body
          ? active
          : performance.now() - lastFocus.at < OPENER_WINDOW_MS
            ? lastFocus.element
            : null
      previousFocusRef.current = previous
      // Remember how to find the opener's replacement once the page is back.
      const trigger = previous?.closest<HTMLElement>('[data-asset-id]') ?? null
      openerRef.current = {
        assetId: trigger?.dataset.assetId ?? null,
        className: trigger?.classList[0] ?? null,
      }
    }
    const close = closeRef.current
    close?.focus()
    return () => {
      // Still on screen means this is the development remount, not a close.
      if (close?.isConnected) return
      const opener = openerRef.current
      restoreFocus(previousFocusRef.current, opener?.assetId ?? null, opener?.className ?? null)
    }
  }, [])

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      onClose()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [onClose])

  // J and K step through the list, T jumps to the tag box. Never while typing.
  const [tagFocus, setTagFocus] = useState(0)
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const key = event.key.toLowerCase()
      if (key === 'j' && onNext) onNext()
      else if (key === 'k' && onPrev) onPrev()
      else if (key === 't') setTagFocus((value) => value + 1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onNext, onPrev])

  useEffect(
    () => () => {
      if (announceTimer.current) window.clearTimeout(announceTimer.current)
    },
    [],
  )

  const announce = (message: string) => {
    setAnnouncement('')
    if (announceTimer.current) window.clearTimeout(announceTimer.current)
    announceTimer.current = window.setTimeout(() => setAnnouncement(message), 40)
  }

  const clampPan = (x: number, y: number, scale: number) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect || scale <= 1) return { x: 0, y: 0 }
    const maxX = (rect.width * (scale - 1)) / 2
    const maxY = (rect.height * (scale - 1)) / 2
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    }
  }

  const applyZoom = (nextScale: number) => {
    const next = Math.min(4, Math.max(1, Math.round(nextScale * 100) / 100))
    setZoom(next)
    if (next === 1) {
      setPan({ x: 0, y: 0 })
      return
    }
    setPan((current) => clampPan(current.x, current.y, next))
  }

  const shiftPan = (dx: number, dy: number) => {
    setPan((current) => clampPan(current.x + dx, current.y + dy, zoom))
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (zoom <= 1) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    }
    setPanning(true)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setPan(
      clampPan(
        drag.originX + event.clientX - drag.startX,
        drag.originY + event.clientY - drag.startY,
        zoom,
      ),
    )
  }

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture(drag.pointerId)) {
      event.currentTarget.releasePointerCapture(drag.pointerId)
    }
  }

  const handlePreviewKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      applyZoom(zoom + 0.25)
      return
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      applyZoom(zoom - 0.25)
      return
    }
    if (event.key === '0') {
      event.preventDefault()
      applyZoom(1)
      return
    }
    if (zoom <= 1) return
    const step = 24
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      shiftPan(-step, 0)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      shiftPan(step, 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      shiftPan(0, -step)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      shiftPan(0, step)
    }
  }

  const copySourceUrl = async () => {
    if (!webUrl) return
    try {
      await navigator.clipboard.writeText(webUrl)
      announce('Source URL copied.')
    } catch {
      announce('Copy is unavailable in this browser.')
    }
  }

  const renderPreview = () => {
    if (asset.kind === 'pdf') {
      return (
        <div className="asset-page-frame" role="img" aria-label={`PDF page for ${asset.label}. ${description}`}>
          <img src={asset.picture ?? asset.thumbnail} alt="" />
          <span className="asset-page-number">1</span>
        </div>
      )
    }

    if (asset.kind === 'web' || asset.kind === 'website_screenshot') {
      const shotAlt =
        asset.kind === 'website_screenshot'
          ? `Captured screenshot of ${asset.label}. ${description}`
          : `Screenshot of ${asset.label}. ${description}`
      return (
        <div className="asset-web-frame">
          <div className="asset-web-chrome">
            <span className="asset-browser-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="asset-web-url" title={webUrl}>
              {webUrl}
            </span>
            <button
              type="button"
              className="asset-copy-url"
              aria-label="Copy source URL"
              title="Copy source URL"
              onClick={() => void copySourceUrl()}
            >
              <CopySimple size={13} aria-hidden="true" />
            </button>
          </div>
          <div className="asset-web-shot">
            <img src={asset.picture ?? asset.thumbnail} alt={shotAlt} />
          </div>
        </div>
      )
    }

    return (
      <div
        className="asset-zoom-viewport"
        ref={viewportRef}
        role="group"
        aria-label={`Image preview of ${asset.label}. Use plus and minus to zoom, arrow keys to pan, zero to reset.`}
        tabIndex={0}
        data-panning={panning ? 'true' : undefined}
        style={{ touchAction: zoom > 1 ? 'none' : 'auto' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onDoubleClick={() => applyZoom(zoom === 1 ? 2 : 1)}
        onKeyDown={handlePreviewKeyDown}
      >
        <img
          className="asset-zoom-image"
          src={asset.picture ?? asset.thumbnail}
          alt={`Preview of ${asset.label}. ${description}`}
          draggable={false}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            transition: panning ? 'none' : 'transform 150ms var(--ease-out)',
            cursor: zoom > 1 ? (panning ? 'grabbing' : 'grab') : 'default',
          }}
        />
      </div>
    )
  }

  const renderPreviewFooter = () => {
    if (!['pdf', 'web', 'website_screenshot'].includes(asset.kind)) {
      return (
        <>
          <span className="asset-preview-hint">
            Drag to pan · + / - to zoom · 0 resets
          </span>
          <div className="asset-zoom-controls" role="group" aria-label="Zoom controls">
            <button
              type="button"
              className="asset-control"
              aria-label="Zoom out"
              onClick={() => applyZoom(zoom - 0.25)}
              disabled={zoom <= 1}
            >
              <Minus size={13} aria-hidden="true" />
            </button>
            <span className="asset-zoom-value" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="asset-control"
              aria-label="Zoom in"
              onClick={() => applyZoom(zoom + 0.25)}
              disabled={zoom >= 4}
            >
              <Plus size={13} aria-hidden="true" />
            </button>
            <span className="asset-control-divider" aria-hidden="true" />
            <button
              type="button"
              className="asset-control"
              aria-label="Reset zoom"
              onClick={() => applyZoom(1)}
              disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
            >
              <ArrowsOutSimple size={13} aria-hidden="true" />
            </button>
          </div>
        </>
      )
    }

    if (asset.kind === 'pdf') {
      return (
        <>
          <span className="asset-preview-hint">
            {isFixture ? 'One page in this fixture' : 'PDF'}
          </span>
          <div className="asset-page-nav" role="group" aria-label="Page navigation">
            <button type="button" className="asset-control" aria-label="Previous page" disabled>
              <CaretLeft size={13} aria-hidden="true" />
            </button>
            <span className="asset-page-count">Page 1 of {isFixture ? 1 : (asset.pageCount ?? 1)}</span>
            <button type="button" className="asset-control" aria-label="Next page" disabled>
              <CaretRight size={13} aria-hidden="true" />
            </button>
          </div>
        </>
      )
    }

    if (asset.kind === 'web') {
      return (
        <>
          <span className="asset-preview-hint">
            {isFixture ? 'Fixture screenshot' : 'Web reference'} · {webHost}
          </span>
          <span className="asset-preview-meta">Link</span>
        </>
      )
    }

    const pages = capture?.pages_captured
    return (
      <>
        <span className="asset-preview-hint">
          {isFixture ? 'Fixture screenshot' : 'Captured page'} · {webHost}
        </span>
        <span className="asset-preview-meta">
          {pages ? `Web capture · ${pages} ${pages === 1 ? 'page' : 'pages'}` : 'Web capture'}
        </span>
      </>
    )
  }

  return (
    <article className="asset-detail" aria-label="Asset detail">
      <p className="fv-sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <header className="asset-detail-bar">
        <div className="asset-bar-left">
          <span className="asset-bar-plate">Plate {plate}</span>
          <span className="asset-bar-divider" aria-hidden="true">
            /
          </span>
          <span className="asset-bar-kind">{KIND_LABEL[asset.kind]}</span>
          <span className="asset-status-chip" data-status={asset.status ?? 'new'}>
            {STATUS_LABEL[asset.status ?? 'new']}
          </span>
          {isFixture ? <span className="asset-fixture-chip">Synthetic fixture</span> : null}
        </div>
        {onPrev || onNext ? (
          <div className="asset-step" role="group" aria-label="Step through references">
            <button
              type="button"
              className="asset-step-button"
              aria-label="Previous reference"
              title="Previous (K)"
              disabled={!onPrev}
              onClick={onPrev}
            >
              <CaretLeft size={13} aria-hidden="true" />
            </button>
            {position ? <span className="asset-step-position">{position}</span> : null}
            <button
              type="button"
              className="asset-step-button"
              aria-label="Next reference"
              title="Next (J)"
              disabled={!onNext}
              onClick={onNext}
            >
              <CaretRight size={13} aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <button
          ref={closeRef}
          type="button"
          className="asset-close"
          aria-label="Back to references"
          onClick={onClose}
        >
          <CaretLeft size={13} aria-hidden="true" />
          <span>Back</span>
        </button>
      </header>

      <div className="asset-body">
        <section className="asset-preview-pane" aria-label="Asset preview">
          <div className="asset-preview-stage" data-kind={asset.kind}>
            {renderPreview()}
          </div>
          <div className="asset-preview-footer">{renderPreviewFooter()}</div>
        </section>

        <aside className="asset-meta" aria-label="Asset record">
          <div className="asset-meta-head">
            <p className="asset-kicker">
              Reference {plate} · {asset.regionName}
            </p>
            <TitleField key={`title-${asset.id}`} asset={asset} onSave={onSave} />
            <p className="asset-source-line">{sourceLine}</p>
            {isSuspect(asset) ? (
              <p className="asset-suspect">
                This capture looks broken, so answers skip it.{' '}
                <button type="button" className="asset-inline-action" onClick={onApproveCapture}>
                  Use it anyway
                </button>
              </p>
            ) : null}
            <div className="asset-actions">
              <button type="button" className="asset-action" onClick={() => onFindSimilar(asset.id)}>
                <MagnifyingGlass size={14} aria-hidden="true" />
                Find similar
              </button>
              <button type="button" className="asset-action" onClick={onDelete}>
                <Trash size={14} aria-hidden="true" />
                Delete
              </button>
            </div>
          </div>

          <TagEditor
            asset={asset}
            claims={claims}
            onJudge={onJudge}
            onEditTags={(facet, change) => onEditTags(asset.id, facet, change)}
            onUndo={onUndoTags}
            focusKey={(focusTagsKey ?? 0) + tagFocus}
            onPrev={onPrev}
            onNext={onNext}
          />

          <NoteField key={`note-${asset.id}`} asset={asset} onSave={onSave} />

          <section className="asset-section" aria-labelledby="asset-reading-title">
            <div className="asset-section-head">
              <h3 className="asset-section-title" id="asset-reading-title">
                Agent reading
              </h3>
              {isFixture ? <span className="asset-mini-chip">Synthetic</span> : null}
            </div>
            <p className="asset-reading">{description}</p>
          </section>

          <div className="asset-facts">
            <div className="asset-fact">
              <dt>License</dt>
              <dd>
                {license ? (
                  <>
                    {license}{' '}
                    {licenseUrl ? (
                      <WebLink url={licenseUrl} />
                    ) : null}
                  </>
                ) : rights === 'third-party-site' ? (
                  <>
                    None recorded
                    <span>Third-party site; local personal study only.</span>
                  </>
                ) : (
                  <>
                    Not recorded
                    <span>{isFixture ? 'No license in the fixture record.' : 'No license on record.'}</span>
                  </>
                )}
              </dd>
            </div>
            {factRows.length || palette.length ? (
              <div className="asset-fact asset-fact--measured">
                <dt>Measured</dt>
                <dd>
                  <div className="asset-fact-list">
                    {factRows.map((row) => (
                      <div className="asset-fact-line" key={row.label}>
                        <span className="asset-fact-key">{row.label}</span>
                        <span className="asset-fact-value">{row.value}</span>
                      </div>
                    ))}
                  </div>
                  {palette.length ? (
                    <div className="asset-palette" aria-label="Measured colour palette">
                      {palette.map((colour) => (
                        <span
                          key={colour.hex}
                          className="asset-palette-swatch"
                          style={{ background: colour.hex }}
                          title={`${colour.hex} · ${Math.round(colour.share * 100)}%`}
                        />
                      ))}
                    </div>
                  ) : null}
                  <span>Measured locally by extractors, never by the agent.</span>
                </dd>
              </div>
            ) : null}
          </div>

          {capture ? (
            <details className="asset-section asset-capture">
              <summary className="asset-section-head">
                <h3 className="asset-section-title">
                  Capture
                </h3>
                <span className="asset-section-count">{capture.tool ?? 'URL capture'}</span>
              </summary>
              <dl className="asset-provenance asset-capture-list">
                {capture.terms_basis ? (
                  <div>
                    <dt>Terms basis</dt>
                    <dd>{capture.terms_basis}</dd>
                  </div>
                ) : null}
                {captureRobots ? (
                  <div>
                    <dt>Robots</dt>
                    <dd>
                      {captureRobots.allowed ? 'Allowed' : 'Disallowed'}
                      {captureRobots.reason ? ` · ${captureRobots.reason}` : ''}
                      {captureRobots.rule ? ` (${captureRobots.rule})` : ''}
                    </dd>
                  </div>
                ) : null}
                {capture.viewport ? (
                  <div>
                    <dt>Viewport</dt>
                    <dd>
                      {capture.viewport.width} × {capture.viewport.height}
                    </dd>
                  </div>
                ) : null}
                {capture.pages_captured ? (
                  <div>
                    <dt>Pages captured</dt>
                    <dd>
                      {capture.pages_captured} {capture.pages_captured === 1 ? 'page' : 'pages'}
                    </dd>
                  </div>
                ) : null}
                {canonicalUrl ? (
                  <div>
                    <dt>Canonical</dt>
                    <dd>
                      <WebLink url={canonicalUrl} />
                    </dd>
                  </div>
                ) : null}
                {sourceUrl && sourceUrl !== canonicalUrl ? (
                  <div>
                    <dt>Source URL</dt>
                    <dd>
                      <WebLink url={sourceUrl} />
                    </dd>
                  </div>
                ) : null}
                {capture.captured_at ? (
                  <div>
                    <dt>Captured</dt>
                    <dd>{formatRunDate(capture.captured_at)}</dd>
                  </div>
                ) : null}
                {captureQuality ? (
                  <div>
                    <dt>Capture quality</dt>
                    <dd>
                      {captureQuality}
                      {capture.quality?.approved ? ' · approved by you' : null}
                    </dd>
                  </div>
                ) : null}
                {captureCompleteness ? (
                  <div>
                    <dt>Completeness</dt>
                    <dd>{captureCompleteness}</dd>
                  </div>
                ) : null}
              </dl>
            </details>
          ) : null}

          {sourceEntries.length ? (
            <details className="asset-section asset-sources">
              <summary className="asset-section-head">
                <h3 className="asset-section-title">
                  Sources
                </h3>
                <span className="asset-section-count">
                  {sourceEntries.length} on record
                </span>
              </summary>
              <ul className="asset-source-list" role="list">
                {sourceEntries.map(({ source, key }) => (
                  <li className="asset-source-row" key={key}>
                    <div className="asset-source-head">
                      <span className="asset-source-name">{source.name}</span>
                      <span className="asset-source-meta">
                        {source.host} / {source.collection}
                      </span>
                    </div>
                    <dl className="asset-provenance asset-source-facts">
                      {source.platform ? (
                        <div>
                          <dt>Platform</dt>
                          <dd>{source.platform}</dd>
                        </div>
                      ) : null}
                      {source.listingUrl ? (
                        <div>
                          <dt>Listing</dt>
                          <dd>
                            {source.listingTitle ? (
                              <span className="asset-source-listing-title">{source.listingTitle}</span>
                            ) : null}
                            <WebLink url={source.listingUrl} />
                          </dd>
                        </div>
                      ) : null}
                      {source.uri ? (
                        <div>
                          <dt>Source</dt>
                          <dd>
                            <WebLink url={source.uri} />
                          </dd>
                        </div>
                      ) : null}
                      {source.discoveredAt || source.discoveredBy ? (
                        <div>
                          <dt>Discovered</dt>
                          <dd>
                            {[source.discoveredBy, source.discoveredAt].filter(Boolean).join(' · ')}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <details className="asset-section">
            <summary className="asset-section-head">
              <h3 className="asset-section-title">
                Provenance
              </h3>
              {isFixture ? <span className="asset-mini-chip">Synthetic fixture</span> : null}
            </summary>
            {isFixture ? (
              <>
                <dl className="asset-provenance">
                  <div>
                    <dt>Provider</dt>
                    <dd>Local fixture</dd>
                  </div>
                  <div>
                    <dt>Model</dt>
                    <dd>vision-agent (fixture)</dd>
                  </div>
                  <div>
                    <dt>Prompt version</dt>
                    <dd>assoc-prompt v0.4</dd>
                  </div>
                  <div>
                    <dt>Latency</dt>
                    <dd>{latency}</dd>
                  </div>
                </dl>
                <p className="asset-provenance-note">
                  <Info size={12} aria-hidden="true" />
                  Values are invented for the fixture. No provider was called.
                </p>
              </>
            ) : run ? (
              <>
                <dl className="asset-provenance">
                  <div>
                    <dt>Agent</dt>
                    <dd>{run.agent ?? run.analyzer}</dd>
                  </div>
                  <div>
                    <dt>Model</dt>
                    <dd>{run.model ?? 'Not recorded'}</dd>
                  </div>
                  <div>
                    <dt>Prompt version</dt>
                    <dd>{run.promptVersion}</dd>
                  </div>
                  <div>
                    <dt>Latency</dt>
                    <dd>{formatLatency(run.latencyMs)}</dd>
                  </div>
                  <div>
                    <dt>Analyzed</dt>
                    <dd>{formatRunDate(run.createdAt)}</dd>
                  </div>
                </dl>
                {run.abstained ? (
                  <p className="asset-provenance-note">
                    <Info size={12} aria-hidden="true" />
                    The agent abstained on this reference.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="asset-provenance-note">
                <Info size={12} aria-hidden="true" />
                {analysis === undefined
                  ? 'Loading the analysis record.'
                  : analysis === null
                    ? 'The analysis record could not be loaded.'
                    : 'Not analyzed yet.'}
              </p>
            )}
          </details>

        </aside>
      </div>
    </article>
  )
}
