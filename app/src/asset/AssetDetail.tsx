import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArrowClockwise,
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  Check,
  CopySimple,
  Graph,
  Info,
  MagnifyingGlass,
  Minus,
  PencilSimple,
  Plus,
  Stack,
  X,
} from '@phosphor-icons/react'
import { FACET_DEFS, valueLabel } from '../data/mock'
import type { Asset, AssetAnalysis, AssetFact, FacetName } from '../types'
import { TagEditor, type TagChange } from './TagEditor'
import './AssetDetail.css'

export interface AssetDetailProps {
  asset: Asset
  onClose: () => void
  onFindSimilar: (assetId: string) => void
  onReanalyze: (assetId: string) => void
  onAcceptConcept: (assetId: string, facet: FacetName, value: string) => void
  onRejectConcept: (assetId: string, facet: FacetName, value: string) => void
  onEditConcept: (
    assetId: string,
    facet: FacetName,
    fromValue: string,
    toValue: string,
  ) => void
  /** Adds or removes one tag. Resolves with null once saved, or the reason it wasn't. */
  onEditTags: (assetId: string, facet: FacetName, change: TagChange) => Promise<string | null>
  /** Step through the list the reference was opened from. */
  onPrev?: () => void
  onNext?: () => void
  /** Where this reference sits in that list, such as "12 of 120". */
  position?: string
  /** Bump to put the cursor in the tag box. */
  focusTagsKey?: number
  /** Reverse the last tag change; resolves with the reason it couldn't. */
  onUndoTags?: () => Promise<string | null>
  /** True only for the dev fixture. Real records never show fixture copy. */
  isFixture?: boolean
  /** The recorded agent run. Undefined while loading, null if it could not load. */
  analysis?: AssetAnalysis | null
}

const KIND_LABEL: Record<Asset['kind'], string> = {
  image: 'Image',
  font: 'Font',
  pdf: 'PDF',
  web: 'Web',
  font_specimen: 'Font',
  pdf_page: 'PDF page',
  website_screenshot: 'Website',
}

const STATUS_LABEL: Record<NonNullable<Asset['status']>, string> = {
  new: 'New',
  enriched: 'Enriched',
  review: 'Review',
  failed: 'Failed',
}

const FACET_LABELS = new Map(FACET_DEFS.map((facet) => [facet.name, facet.label]))

const CONCEPT_FACETS: FacetName[] = [
  'technique',
  'composition',
  'type_style',
  'style',
  'hue',
  'color_treatment',
  'format',
  'type_class',
  'image_kind',
]

const EVIDENCE: Record<FacetName, (label: string) => string> = {
  technique: (label) => `Surface and edge detail carry ${label} as the print method.`,
  composition: (label) => `The frame is organised as ${label}, not as a neutral container.`,
  type_style: (label) => `The letterforms read as ${label} at display size.`,
  type_class: (label) => `Stroke contrast and terminals point to ${label}.`,
  hue: (label) => `The dominant ink is ${label}.`,
  color_treatment: (label) => `The paper and ink sit in a ${label} treatment.`,
  image_kind: (label) => `The image content reads as ${label}.`,
  style: (label) => `The overall handling sits closest to ${label}.`,
  format: (label) => `The object is a ${label}.`,
}

const GLYPHS = 'AaRg&SsQqMmEeGgKk'

type Association = {
  id: string
  facet: FacetName
  facetLabel: string
  value: string
  concept: string
  /** Null when no agent proposal backs the tag. */
  confidence: number | null
  evidence: string
}

type AssocState = 'accepted' | 'rejected'

const FROM_RECORD = 'Set on the record, not proposed by the agent.'

function buildAssociations(
  asset: Asset,
  isFixture: boolean,
  analysis: AssetAnalysis | null | undefined,
): Association[] {
  const seen = new Set<string>()
  const list: Association[] = []
  let rank = 0

  CONCEPT_FACETS.forEach((facet) => {
    const value = asset.facets[facet][0]
    if (!value || value === 'none' || value === 'other') return
    const concept = valueLabel(facet, value)
    const key = concept.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    // The fixture invents a confidence from the seed. Real records only show
    // what the agent recorded for this exact tag.
    const hypothesis = isFixture
      ? undefined
      : analysis?.hypotheses.find((entry) => entry.facet === facet && entry.value === value)
    const confidence = isFixture
      ? Math.round((0.64 + (((asset.seed >>> ((rank * 5) % 28)) % 30) / 100)) * 100) / 100
      : (hypothesis?.confidence ?? null)
    list.push({
      id: `${facet}:${value}`,
      facet,
      facetLabel: FACET_LABELS.get(facet) ?? facet,
      value,
      concept,
      confidence,
      evidence: isFixture ? EVIDENCE[facet](concept) : (hypothesis?.evidence ?? FROM_RECORD),
    })
    rank += 1
  })

  return list.sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1)).slice(0, 5)
}

// Only known values: free text here used to save typos as new concepts.
function resolveValue(facet: FacetName, draft: string): string | null {
  const trimmed = draft.trim()
  if (!trimmed) return ''
  const definition = FACET_DEFS.find((entry) => entry.name === facet)
  const match = definition?.values.find(
    (value) => value.value === trimmed || value.label.toLowerCase() === trimmed.toLowerCase(),
  )
  return match?.value ?? null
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

function fontStackFor(asset: Asset): string {
  const classes = asset.facets.type_class.join(' ')
  if (classes.includes('mono')) return 'var(--font-mono)'
  if (classes.includes('sans')) return 'var(--font-ui)'
  return 'var(--font-display)'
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
    document.querySelector<HTMLElement>('.fld-nav-search input')?.focus()
  }
  attempt(2)
}

export function AssetDetail({
  asset,
  onClose,
  onFindSimilar,
  onReanalyze,
  onAcceptConcept,
  onRejectConcept,
  onEditConcept,
  onEditTags,
  onPrev,
  onNext,
  position,
  focusTagsKey,
  onUndoTags,
  isFixture = false,
  analysis,
}: AssetDetailProps) {
  const associations = useMemo(
    () => buildAssociations(asset, isFixture, analysis),
    [asset, isFixture, analysis],
  )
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

  const [notes, setNotes] = useState('')
  const [noteKept, setNoteKept] = useState(false)
  const [assocStates, setAssocStates] = useState<Record<string, AssocState>>({})
  const [editedValues, setEditedValues] = useState<Record<string, string>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const [placed, setPlaced] = useState(false)
  const [inCluster, setInCluster] = useState(false)
  const [actionNote, setActionNote] = useState('')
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
  const rightsNote =
    rights === 'third-party-site'
      ? 'Third-party site; local personal study only.'
      : rights === 'open-licence'
        ? 'Open licence; see the recorded terms.'
        : 'No rights statement on record.'
  const plate = String(asset.index + 1).padStart(3, '0')
  const glyph = GLYPHS[(asset.seed >>> 0) % GLYPHS.length] ?? 'A'
  const typeClassLabel =
    asset.facets.type_class.map((value) => valueLabel('type_class', value)).join(', ') || 'Type'
  const typeStyleLabel =
    asset.facets.type_style.map((value) => valueLabel('type_style', value)).join(', ') || 'Regular'
  const styleTokens = asset.facets.type_style.join(' ')
  const specimenStyle: CSSProperties = {
    fontFamily: fontStackFor(asset),
    fontWeight: styleTokens.includes('bold') || styleTokens.includes('high_contrast') ? 600 : 400,
    letterSpacing: styleTokens.includes('condensed')
      ? '-0.045em'
      : styleTokens.includes('extended')
        ? '0.03em'
        : '0',
  }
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
    setNotes('')
    setNoteKept(false)
    setAssocStates({})
    setEditedValues({})
    setEditingId(null)
    setEditDraft('')
    setEditError(null)
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setPlaced(false)
    setInCluster(false)
    setActionNote('')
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
      if (event.key !== 'Escape') return
      if (editingId) {
        setEditingId(null)
        setEditError(null)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [editingId, onClose])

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

  const currentValue = (association: Association) =>
    editedValues[association.id] ?? association.value

  const conceptFor = (association: Association) =>
    valueLabel(association.facet, currentValue(association))

  const acceptAssociation = (association: Association) => {
    const value = currentValue(association)
    setAssocStates((current) => ({ ...current, [association.id]: 'accepted' }))
    onAcceptConcept(asset.id, association.facet, value)
    announce(`Accepted ${conceptFor(association)}.`)
  }

  const rejectAssociation = (association: Association) => {
    const value = currentValue(association)
    setAssocStates((current) => ({ ...current, [association.id]: 'rejected' }))
    onRejectConcept(asset.id, association.facet, value)
    announce(`Rejected ${conceptFor(association)}.`)
  }

  const startEdit = (association: Association) => {
    setEditingId(association.id)
    setEditDraft(valueLabel(association.facet, currentValue(association)))
    setEditError(null)
  }

  const saveEdit = (association: Association) => {
    const next = resolveValue(association.facet, editDraft)
    if (next === '') {
      setEditError('A concept needs a name.')
      return
    }
    if (next === null) {
      setEditError('Pick a known value from the list.')
      return
    }
    const previous = currentValue(association)
    if (next !== previous) {
      setEditedValues((current) => ({ ...current, [association.id]: next }))
      onEditConcept(asset.id, association.facet, previous, next)
      announce('Concept label updated.')
    }
    setEditingId(null)
    setEditError(null)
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

  const togglePlaced = () => {
    const next = !placed
    setPlaced(next)
    setActionNote(
      next
        ? 'Marked on the field in this view. No file was written.'
        : 'Removed from the field in this view.',
    )
    announce(next ? 'Marked on the field.' : 'Removed from the field.')
  }

  const toggleCluster = () => {
    const next = !inCluster
    setInCluster(next)
    setActionNote(
      next
        ? `Added to ${asset.regionName} in this view. No file was written.`
        : `Removed from ${asset.regionName} in this view.`,
    )
    announce(next ? `Added to ${asset.regionName}.` : `Removed from ${asset.regionName}.`)
  }

  const handleReanalyze = () => {
    onReanalyze(asset.id)
    setActionNote('Re-analysis queued for this asset.')
    announce('Re-analysis queued for this asset.')
  }

  const handleNoteBlur = () => {
    if (!notes.trim()) {
      setNoteKept(false)
      return
    }
    setNoteKept(true)
    announce('Note kept for this session.')
  }

  const renderPreview = () => {
    if (asset.kind === 'font') {
      return (
        <div
          className="asset-specimen"
          role="img"
          aria-label={`Font specimen for ${asset.label}. ${description}`}
        >
          <div className="asset-specimen-top">
            <span>Type specimen</span>
            <span>{typeClassLabel}</span>
          </div>
          <div className="asset-specimen-glyph" style={specimenStyle} aria-hidden="true">
            {glyph}
          </div>
          <div className="asset-specimen-alphabet" style={specimenStyle} aria-hidden="true">
            Aa Bb Cc Dd Ee Ff Gg Hh 0123
          </div>
          <div className="asset-specimen-foot">
            <img src={asset.thumbnail} alt="" />
            <div>
              {isFixture ? (
                <>
                  <span>Synthetic specimen</span>
                  <p>
                    The fixture draws this glyph locally. The source font file is not bundled.
                  </p>
                </>
              ) : (
                <>
                  <span>Stand-in specimen</span>
                  <p>
                    Drawn in an app typeface of the same class. The thumbnail comes from the font
                    file.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )
    }

    if (asset.kind === 'pdf') {
      return (
        <div className="asset-page-frame" role="img" aria-label={`PDF page for ${asset.label}. ${description}`}>
          <img src={asset.thumbnail} alt="" />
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
            <img src={asset.thumbnail} alt={shotAlt} />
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
          src={asset.thumbnail}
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
    if (asset.kind === 'image') {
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

    if (asset.kind === 'website_screenshot') {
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
      <>
        <span className="asset-preview-hint">
          {isFixture ? 'Synthetic specimen sheet' : 'Specimen sheet'}
        </span>
        <span className="asset-preview-meta">{typeStyleLabel}</span>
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
            <h2 className="asset-title">{asset.label}</h2>
            <p className="asset-source-line">{sourceLine}</p>
          </div>

          <TagEditor
            asset={asset}
            onEditTags={(facet, change) => onEditTags(asset.id, facet, change)}
            onUndo={onUndoTags}
            focusKey={(focusTagsKey ?? 0) + tagFocus}
            onPrev={onPrev}
            onNext={onNext}
          />

          <div className="asset-facts">
            <div className="asset-fact">
              <dt>License</dt>
              <dd>
                {license ? (
                  <>
                    {license}
                    {licenseUrl ? (
                      <a
                        className="asset-link"
                        href={licenseUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {licenseUrl}
                      </a>
                    ) : null}
                  </>
                ) : rights === 'third-party-site' ? (
                  <>
                    No reuse license recorded
                    <span>Third-party site · local personal study only.</span>
                  </>
                ) : (
                  <>
                    Not recorded
                    <span>{isFixture ? 'No license in the fixture record.' : 'No license on record.'}</span>
                  </>
                )}
              </dd>
            </div>
            <div className="asset-fact">
              <dt>Rights</dt>
              <dd>
                {rights ?? 'Not recorded'}
                <span>{rightsNote}</span>
              </dd>
            </div>
            <div className="asset-fact">
              <dt>Sources</dt>
              <dd>
                {asset.sourceCount} {asset.sourceCount === 1 ? 'source' : 'sources'}
                <span>
                  {asset.sources.map((source) => source.name).join(', ') || 'None on record'}
                </span>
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
            <section className="asset-section asset-capture" aria-labelledby="asset-capture-title">
              <div className="asset-section-head">
                <h3 className="asset-section-title" id="asset-capture-title">
                  Capture
                </h3>
                <span className="asset-section-count">{capture.tool ?? 'URL capture'}</span>
              </div>
              <dl className="asset-provenance asset-capture-list">
                {capture.rights || rights ? (
                  <div>
                    <dt>Rights</dt>
                    <dd>{capture.rights ?? rights}</dd>
                  </div>
                ) : null}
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
                      <a className="asset-link" href={canonicalUrl} target="_blank" rel="noreferrer">
                        {canonicalUrl}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {sourceUrl ? (
                  <div>
                    <dt>Source URL</dt>
                    <dd>
                      <a className="asset-link" href={sourceUrl} target="_blank" rel="noreferrer">
                        {sourceUrl}
                      </a>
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
                    <dd>{captureQuality}</dd>
                  </div>
                ) : null}
                {captureCompleteness ? (
                  <div>
                    <dt>Completeness</dt>
                    <dd>{captureCompleteness}</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          ) : null}

          {sourceEntries.length ? (
            <section className="asset-section asset-sources" aria-labelledby="asset-sources-title">
              <div className="asset-section-head">
                <h3 className="asset-section-title" id="asset-sources-title">
                  Sources
                </h3>
                <span className="asset-section-count">
                  {sourceEntries.length} on record
                </span>
              </div>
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
                            <a
                              className="asset-link"
                              href={source.listingUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {source.listingUrl}
                            </a>
                          </dd>
                        </div>
                      ) : null}
                      {source.uri ? (
                        <div>
                          <dt>Source</dt>
                          <dd>
                            <a className="asset-link" href={source.uri} target="_blank" rel="noreferrer">
                              {source.uri}
                            </a>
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
                      {source.license ? (
                        <div>
                          <dt>License</dt>
                          <dd>
                            {source.license}
                            {licenseUrl ? (
                              <>
                                {' '}
                                <a
                                  className="asset-link"
                                  href={licenseUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {licenseUrl}
                                </a>
                              </>
                            ) : null}
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <div className="asset-note-field">
            <div className="asset-note-head">
              <label className="asset-label" htmlFor="asset-note">
                Notes
              </label>
              {noteKept ? (
                <span className="asset-note-kept">
                  <Check size={11} weight="bold" aria-hidden="true" />
                  Kept
                </span>
              ) : null}
            </div>
            <textarea
              id="asset-note"
              className="asset-note-input"
              value={notes}
              rows={3}
              placeholder="What is worth keeping here?"
              onChange={(event) => {
                setNotes(event.target.value)
                setNoteKept(false)
              }}
              onBlur={handleNoteBlur}
            />
            <p className="asset-helper">Held for this session only.</p>
          </div>

          <section className="asset-section" aria-labelledby="asset-reading-title">
            <div className="asset-section-head">
              <h3 className="asset-section-title" id="asset-reading-title">
                Agent reading
              </h3>
              {isFixture ? <span className="asset-mini-chip">Synthetic</span> : null}
            </div>
            <p className="asset-reading">{description}</p>
          </section>

          <section className="asset-section" aria-labelledby="asset-concepts-title">
            <div className="asset-section-head">
              <h3 className="asset-section-title" id="asset-concepts-title">
                Concept associations
              </h3>
              <span className="asset-section-count">
                {associations.length} {isFixture ? 'proposed' : 'on record'}
              </span>
            </div>

            <ul className="asset-assoc-list" role="list">
              {associations.map((association) => {
                const state = assocStates[association.id]
                const concept = conceptFor(association)
                const confidence =
                  association.confidence === null ? null : Math.round(association.confidence * 100)
                const isEditing = editingId === association.id
                return (
                  <li
                    key={association.id}
                    className="asset-assoc"
                    data-state={state}
                    style={{ '--assoc-hue': `var(--facet-${association.facet})` } as CSSProperties}
                  >
                    <div className="asset-assoc-top">
                      <div className="asset-assoc-heading">
                        <p className="asset-assoc-label">{concept}</p>
                        <p className="asset-assoc-facet">
                          <span className="asset-assoc-dot" aria-hidden="true" />
                          {association.facetLabel}
                        </p>
                      </div>
                      {confidence === null ? null : (
                        <span className="asset-assoc-confidence">{confidence}% confidence</span>
                      )}
                    </div>

                    {confidence === null ? null : (
                      <span className="asset-assoc-meter" aria-hidden="true">
                        <span style={{ width: `${confidence}%` }} />
                      </span>
                    )}
                    <p className="asset-assoc-evidence">{association.evidence}</p>

                    {isEditing ? (
                      <div className="asset-assoc-edit">
                        <label className="fv-sr-only" htmlFor={`assoc-edit-${association.id}`}>
                          Concept label
                        </label>
                        <input
                          id={`assoc-edit-${association.id}`}
                          className="asset-assoc-input"
                          value={editDraft}
                          list={`assoc-values-${association.id}`}
                          autoFocus
                          onChange={(event) => {
                            setEditDraft(event.target.value)
                            if (editError) setEditError(null)
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              saveEdit(association)
                            }
                          }}
                        />
                        <datalist id={`assoc-values-${association.id}`}>
                          {FACET_DEFS.find((entry) => entry.name === association.facet)?.values.map(
                            (entry) => <option key={entry.value} value={entry.label} />,
                          )}
                        </datalist>
                        <button
                          type="button"
                          className="asset-assoc-action asset-assoc-action--accept"
                          aria-label="Save concept label"
                          onClick={() => saveEdit(association)}
                        >
                          <Check size={13} weight="bold" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="asset-assoc-action"
                          aria-label="Cancel concept edit"
                          onClick={() => {
                            setEditingId(null)
                            setEditError(null)
                          }}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ) : state ? (
                      <div className="asset-assoc-decision" data-state={state}>
                        {state === 'accepted' ? (
                          <Check size={12} weight="bold" aria-hidden="true" />
                        ) : (
                          <X size={12} weight="bold" aria-hidden="true" />
                        )}
                        {state === 'accepted' ? 'Accepted' : 'Rejected'}
                      </div>
                    ) : (
                      <div className="asset-assoc-actions">
                        <button
                          type="button"
                          className="asset-assoc-action asset-assoc-action--accept"
                          aria-label={`Accept the ${concept} concept`}
                          title="Accept"
                          onClick={() => acceptAssociation(association)}
                        >
                          <Check size={13} weight="bold" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="asset-assoc-action asset-assoc-action--reject"
                          aria-label={`Reject the ${concept} concept`}
                          title="Reject"
                          onClick={() => rejectAssociation(association)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="asset-assoc-action"
                          aria-label={`Edit the ${concept} concept`}
                          title="Edit"
                          onClick={() => startEdit(association)}
                        >
                          <PencilSimple size={13} aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    {isEditing && editError ? (
                      <p className="asset-assoc-edit-error" role="alert">
                        {editError}
                      </p>
                    ) : null}
                  </li>
                )
              })}
            </ul>

            {!associations.length ? (
              <p className="asset-helper">No concepts proposed for this record.</p>
            ) : null}
          </section>


          <section className="asset-section" aria-labelledby="asset-provenance-title">
            <div className="asset-section-head">
              <h3 className="asset-section-title" id="asset-provenance-title">
                Provenance
              </h3>
              {isFixture ? <span className="asset-mini-chip">Synthetic fixture</span> : null}
            </div>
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
                    : 'Not analyzed yet. Concepts above come from the record’s tags.'}
              </p>
            )}
          </section>

          <section className="asset-section" aria-labelledby="asset-actions-title">
            <div className="asset-section-head">
              <h3 className="asset-section-title" id="asset-actions-title">
                Actions
              </h3>
            </div>
            <div className="asset-actions">
              <button
                type="button"
                className="asset-action asset-action--primary"
                onClick={() => onFindSimilar(asset.id)}
              >
                <MagnifyingGlass size={14} aria-hidden="true" />
                Find similar
              </button>
              <button
                type="button"
                className="asset-action"
                data-active={placed ? 'true' : undefined}
                aria-pressed={placed}
                onClick={togglePlaced}
              >
                <Graph size={14} aria-hidden="true" />
                {placed ? 'On the field' : 'Place in graph'}
              </button>
              <button
                type="button"
                className="asset-action"
                data-active={inCluster ? 'true' : undefined}
                aria-pressed={inCluster}
                onClick={toggleCluster}
              >
                <Stack size={14} aria-hidden="true" />
                {inCluster ? 'In cluster' : 'Add to cluster'}
              </button>
              <button type="button" className="asset-action" onClick={handleReanalyze}>
                <ArrowClockwise size={14} aria-hidden="true" />
                Re-analyze
              </button>
            </div>
            <p className="asset-action-note">
              {actionNote || 'Local actions only. No upload leaves this screen.'}
            </p>
          </section>
        </aside>
      </div>
    </article>
  )
}
