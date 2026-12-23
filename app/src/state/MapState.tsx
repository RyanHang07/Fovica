import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  AppSettings,
  Asset,
  CaptureItem,
  ClusterResult,
  Edge,
  EnrichmentStatus,
  FacetName,
  LayoutRow,
  MotionPreference,
  ReviewItem,
  ReviewQueueResponse,
} from '../types'
import { MOCK_CAPTURES, MOCK_REVIEW_ITEMS, valueLabel } from '../data/mock'
import { useAssets, useEdges, useLayout } from '../data/hooks'
import {
  approveSuspect,
  editReviewValue,
  fetchEnrichmentStatus,
  fetchLocalOnly,
  saveLocalOnly,
  fetchReviewQueue,
  ingestPaths,
  ingestUrls,
  isSuspect,
  restoreReview,
  retryReviewJobs,
  saveAssetDetails,
  submitReviewVerdict,
  type AssetDetails,
  type IngestResponse,
  setDeleted,
} from '../data/client'
import { clusterName, originalClusterQuery, saveClusterName } from '../lib/clusterNames'
import { apiFetch } from '../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { computeEdges, computeFacetEdges, computeLayout } from '../data/graph'
import { loadFallback } from '../data/fallback'
import { buildClusterResult } from '../lib/query'
import {
  planBatchTagEdit,
  planTagEdit,
  recordToChanges,
  withTagEdits,
  type TagEditRecord,
  type TagFacets,
} from '../asset/tags'

const SETTINGS_KEY = 'fovica.settings.v1'

/** The packaged app ships without the synthetic fixture. These empty arrays are
    what a fresh install renders until real references arrive. */
const EMPTY_LIBRARY = {
  assets: [] as Asset[],
  layout: [] as LayoutRow[],
  edges: [] as Edge[],
  reviewItems: [] as ReviewItem[],
  captures: [] as CaptureItem[],
}

const DEFAULT_SETTINGS: AppSettings = {
  provider: 'OpenCode',
  model: 'vision-agent',
  budget: 12,
  spent: 0,
  localOnly: true,
  analysisDepth: 'standard',
  darkMode: true,
  highContrast: false,
  motion: 'system',
  reducedMotion: false,
  edgeBrightness: 1,
  ambient: false,
  cornerMap: true,
}

const EDGE_BRIGHTNESS_MIN = 0.5
const EDGE_BRIGHTNESS_MAX = 3

function clampEdgeBrightness(value: unknown): number {
  const next = typeof value === 'number' && Number.isFinite(value) ? value : 1
  return Math.min(EDGE_BRIGHTNESS_MAX, Math.max(EDGE_BRIGHTNESS_MIN, next))
}

interface MapStateValue {
  /** Everything, approved or still waiting on Approve. */
  allAssets: Asset[]
  /** What the reader let in: the library, search, clusters and map. */
  approvedAssets: Asset[]
  /** What the map draws: the approved references and their links. */
  map: { assets: Asset[]; layout: LayoutRow[]; edges: Edge[] }
  layout: LayoutRow[]
  edges: Edge[]
  regions: { id: string; name: string; count: number }[]
  /** True when the dev build is showing synthetic sample rows. */
  isFixture: boolean
  /** True when the library has settled with no references. */
  libraryEmpty: boolean
  /** True while the first assets response has not arrived (packaged build). */
  libraryLoading: boolean
  query: string
  /** The query as answers and search read it: a renamed group's own name. */
  askedQuery: string
  result: ClusterResult | null
  selectedId: string | null
  hoveredId: string | null
  settings: AppSettings
  reviewItems: ReviewItem[]
  captures: CaptureItem[]
  /** Read-only enrichment counts; null until the sidecar reports. */
  enrichment: EnrichmentStatus | null
  runQuery: (query: string) => void
  clearQuery: () => void
  selectNode: (assetId: string | null) => void
  hoverNode: (assetId: string | null) => void
  /** Let a suspect capture count in answers. Resolves like `judgeClaim`. */
  approveCapture: (assetId: string) => Promise<string | null>
  /** The service answered at least once, but does not any more. */
  libraryUnreachable: boolean
  /** Rename a cluster locally; the field, panel and status read the new name. */
  renameRegion: (id: string, name: string) => void
  setSettings: (next: Partial<AppSettings>) => void
  /** Why the last local-only change was not saved. */
  localOnlyError: string | null
  /** Add an open claim as a tag, or turn it down. Resolves to null once saved,
      or to a short reason the UI shows when it was not. */
  judgeClaim: (item: ReviewItem, verdict: 'accepted' | 'rejected') => Promise<string | null>
  retryReview: (items: ReviewItem[]) => Promise<string | null>
  /** Save a title, a note or the checked mark. Shown at once, put back if refused. */
  saveDetails: (assetId: string, details: AssetDetails) => Promise<string | null>
  /** Tag edits made in this session, laid over the library until it refetches. */
  tagEdits: Record<string, TagFacets>
  /** Add, remove or swap one tag on a reference. A full facet swaps its last
      value for the new one. Resolves like `judgeClaim`. */
  editTags: (
    assetId: string,
    facet: FacetName,
    change: { add?: string; remove?: string },
  ) => Promise<string | null>
  /** Add or remove one tag across many references, saved as one change.
      References whose facet is already full are skipped and counted. */
  editTagsMany: (
    assetIds: string[],
    facet: FacetName,
    change: { add?: string; remove?: string },
  ) => Promise<{ problem: string | null; changed: number; full: number }>
  /** Take references out of the library. Hidden at once, put back if refused. */
  deleteAssets: (assetIds: string[]) => Promise<string | null>
  /** The last saved change, which Undo reverses. Earlier ones follow it. */
  lastChange: { label: string } | null
  /** Reverse the last change. Resolves with what was undone and on which
      reference, or the reason nothing was. */
  undoChange: () => Promise<UndoOutcome>
  retryCapture: (id: string) => void
  addCapture: (capture: CaptureItem) => void
  /** Import any mix of local paths and URLs; refreshes the library on success. */
  importPaths: (paths: string[]) => Promise<IngestResponse>
  /** Capture a URL and keep the Inbox card in sync with the result. */
  captureUrl: (url: string) => Promise<void>
}

export interface UndoOutcome {
  problem: string | null
  label: string | null
  assetId: string | null
}

interface Change {
  label: string
  /** The one reference it touched; null for a batch. */
  assetId: string | null
  /** Resolves to null once put back, or to the reason it was not. */
  undo: () => Promise<string | null>
}

const UNREACHABLE = "Couldn't reach the library. Nothing was saved."
/** Enough to walk back a long sitting without keeping every row forever. */
const HISTORY_LIMIT = 200

type OwnDetails = Pick<Asset, 'label' | 'originalLabel' | 'note' | 'checkedAt'>

/** What a saved title, note or checked mark makes of a reference. Mirrors the
    sidecar, so the change shows before it answers. */
function withDetails(asset: Asset, details: AssetDetails): OwnDetails {
  const next: OwnDetails = {
    label: asset.label,
    originalLabel: asset.originalLabel ?? null,
    note: asset.note ?? null,
    checkedAt: asset.checkedAt ?? null,
  }
  if (details.label !== undefined) {
    const imported = asset.originalLabel ?? asset.label
    next.label = details.label.trim().replace(/\s+/g, ' ') || imported
    next.originalLabel = next.label === imported ? null : imported
  }
  if (details.note !== undefined) next.note = details.note.trim() || null
  if (details.checked !== undefined) next.checkedAt = details.checked ? new Date().toISOString() : null
  return next
}

const MapStateContext = createContext<MapStateValue | null>(null)

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function kindForPath(path: string): CaptureItem['kind'] {
  if (/^https?:\/\//i.test(path)) return 'web'
  if (/\.pdf$/i.test(path)) return 'pdf'
  if (/\.(ttf|otf|woff2?)$/i.test(path)) return 'font'
  return 'image'
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'
const MOTION_CHOICES: readonly MotionPreference[] = ['system', 'reduce', 'full']

function systemPrefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION_QUERY).matches
}

/** Earlier builds stored `reducedMotion` itself, which was only ever the OS
    setting copied at first launch (there was no in-app control). It is
    ignored, so the OS setting applies again until the reader chooses (A-014). */
function readStoredSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return DEFAULT_SETTINGS
    const stored = JSON.parse(raw) as Partial<AppSettings>
    return {
      ...DEFAULT_SETTINGS,
      ...stored,
      motion: MOTION_CHOICES.includes(stored.motion as MotionPreference)
        ? (stored.motion as MotionPreference)
        : 'system',
      reducedMotion: false,
      // The sidecar holds the real value; assume the strict one until it answers.
      localOnly: true,
      edgeBrightness: clampEdgeBrightness(stored.edgeBrightness),
      ambient: stored.ambient === true,
      cornerMap: stored.cornerMap !== false,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

function resolveReducedMotion(motion: MotionPreference, systemReduced: boolean): boolean {
  return motion === 'reduce' || (motion === 'system' && systemReduced)
}

export function MapStateProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const assetsQuery = useAssets()
  const layoutQuery = useLayout()
  const edgesQuery = useEdges()
  const sidecarAssets = assetsQuery.data?.items
  const sidecarActive = !!sidecarAssets && sidecarAssets.length > 0

  // `?empty=1` is a development preview of an install with no library: it hides
  // the fixture without changing the build. Packaged builds never need it.
  const forceEmpty =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('empty')

  // The fixture is a development aid. A packaged build never shows it: an empty
  // library is an empty library, and the first-run path explains what to do.
  const fixtureActive = import.meta.env.DEV && !sidecarActive && !forceEmpty
  const fallback = fixtureActive ? loadFallback() : EMPTY_LIBRARY
  const loadedAssets: Asset[] = sidecarActive ? (sidecarAssets as Asset[]) : fallback.assets
  // Titles, notes and checked marks saved in this session, laid over the
  // library so they show before it refetches.
  const [ownDetails, setOwnDetails] = useState<Record<string, OwnDetails>>({})
  // Deleted a moment ago, and still in the last answer from the library.
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(() => new Set())
  const allAssets = useMemo(() => {
    const kept = deletedIds.size
      ? loadedAssets.filter((asset) => !deletedIds.has(asset.id))
      : loadedAssets
    return Object.keys(ownDetails).length
      ? kept.map((asset) => (ownDetails[asset.id] ? { ...asset, ...ownDetails[asset.id] } : asset))
      : kept
  }, [loadedAssets, ownDetails, deletedIds])
  // The demo library is not reviewed, so all of it counts.
  const approvedAssets = useMemo(
    () => (sidecarActive ? allAssets.filter((asset) => asset.checkedAt) : allAssets),
    [sidecarActive, allAssets],
  )
  // Only a settled, empty result counts as empty. While the first response is in
  // flight the UI shows a loading line instead of a premature first run.
  // A service that cannot be reached says nothing about the library either.
  const libraryEmpty = !sidecarActive && !fixtureActive && (forceEmpty || assetsQuery.isSuccess)
  const libraryLoading = !sidecarActive && !fixtureActive && !libraryEmpty
  const libraryUnreachable = !fixtureActive && !forceEmpty && assetsQuery.isError

  const [query, setQuery] = useState('')
  const [result, setResult] = useState<ClusterResult | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [namesVersion, setNamesVersion] = useState(0)
  const regions = useMemo(() => {
    const byRegion = new Map<string, { id: string; name: string; count: number }>()
    approvedAssets.forEach((asset) => {
      const current = byRegion.get(asset.region)
      if (current) current.count += 1
      else byRegion.set(asset.region, { id: asset.region, name: clusterName(asset.region, asset.regionName), count: 1 })
    })
    return Array.from(byRegion.values()).sort((a, b) => b.count - a.count)
    // namesVersion re-reads renamed clusters from storage.
  }, [approvedAssets, namesVersion]) // eslint-disable-line react-hooks/exhaustive-deps
  const [storedSettings, setSettingsState] = useState<AppSettings>(readStoredSettings)
  const [systemReducedMotion, setSystemReducedMotion] = useState(systemPrefersReducedMotion)
  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION_QUERY)
    const onChange = () => setSystemReducedMotion(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  const settings = useMemo<AppSettings>(
    () => ({
      ...storedSettings,
      reducedMotion: resolveReducedMotion(storedSettings.motion, systemReducedMotion),
    }),
    [storedSettings, systemReducedMotion],
  )
  const [reviewItems, setReviewItems] = useState<ReviewItem[]>(() =>
    import.meta.env.DEV ? MOCK_REVIEW_ITEMS : [],
  )
  const [captures, setCaptures] = useState<CaptureItem[]>(() =>
    import.meta.env.DEV ? MOCK_CAPTURES : [],
  )
  const [enrichment, setEnrichment] = useState<EnrichmentStatus | null>(null)
  const [localOnlyError, setLocalOnlyError] = useState<string | null>(null)

  const sidecarAnswered = assetsQuery.isSuccess
  useEffect(() => {
    if (!sidecarAnswered) return
    let cancelled = false
    fetchLocalOnly()
      .then((localOnly) => {
        if (!cancelled) setSettingsState((current) => ({ ...current, localOnly }))
      })
      .catch(() => {
        // Keep showing the strict default.
      })
    return () => {
      cancelled = true
    }
  }, [sidecarAnswered])

  useEffect(() => {
    if (!sidecarActive) {
      setEnrichment(null)
      return
    }
    let cancelled = false
    const load = () => {
      fetchEnrichmentStatus()
        .then((status) => {
          if (!cancelled) setEnrichment(status)
        })
        .catch(() => {
          // An older sidecar without the endpoint should not break Audit.
        })
    }
    load()
    const timer = window.setInterval(load, 10_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [sidecarActive])

  // Review is derived from persisted rows, so polling is cheap and keeps the
  // queue honest while a batch lands in the background.
  useEffect(() => {
    if (!sidecarActive) {
      setReviewItems(import.meta.env.DEV ? MOCK_REVIEW_ITEMS : [])
      return
    }
    let cancelled = false
    const load = () => {
      fetchReviewQueue()
        .then((queue) => {
          if (!cancelled) setReviewItems(queue.items)
        })
        .catch(() => {
          // An older sidecar without the endpoint keeps the fixture queue.
        })
    }
    load()
    const timer = window.setInterval(load, 10_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [sidecarActive])

  /** Assets are authoritative on the sidecar; positions follow asynchronously. */
  const refreshLibrary = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['assets'] })
    const refreshMap = () => {
      queryClient.invalidateQueries({ queryKey: ['layout'] })
      queryClient.invalidateQueries({ queryKey: ['edges'] })
    }
    window.setTimeout(refreshMap, 900)
    window.setTimeout(refreshMap, 2200)
  }, [queryClient])

  const captureFromImport = useCallback((result: IngestResponse) => {
    const added: CaptureItem[] = []
    for (const asset of result.assets) {
      added.push({
        id: `capture-${asset.id}`,
        name: asset.label,
        kind: asset.kind,
        thumbnail: asset.thumbnail,
        status: 'ready',
        addedAt: 'just now',
      })
    }
    for (const duplicate of result.duplicates) {
      const isUrl = /^https?:\/\//i.test(duplicate.path)
      added.push({
        id: `capture-dup-${duplicate.sha256}`,
        name: baseName(duplicate.path),
        kind: duplicate.kind,
        status: 'ready',
        sourceUrl: isUrl ? duplicate.path : undefined,
        sourcePath: isUrl ? undefined : duplicate.path,
        addedAt: 'just now',
        error: 'Already in the library',
      })
    }
    result.failed.forEach((failure, index) => {
      const isUrl = /^https?:\/\//i.test(failure.path)
      added.push({
        id: `capture-failed-${Date.now()}-${index}`,
        name: baseName(failure.path),
        kind: kindForPath(failure.path),
        status: 'failed',
        sourceUrl: isUrl ? failure.path : undefined,
        sourcePath: isUrl ? undefined : failure.path,
        addedAt: 'just now',
        error: failure.error,
      })
    })
    if (!added.length) return
    setCaptures((items) => {
      const seen = new Set(items.map((item) => item.id))
      return [...added.filter((item) => !seen.has(item.id)), ...items]
    })
  }, [])

  const importPaths = useCallback(
    async (paths: string[]) => {
      const result = await ingestPaths(paths)
      captureFromImport(result)
      refreshLibrary()
      return result
    },
    [captureFromImport, refreshLibrary],
  )

  const captureUrl = useCallback(
    async (url: string) => {
      const id = `capture-url-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setCaptures((items) => [
        { id, name: url, kind: 'web', status: 'analyzing', sourceUrl: url, addedAt: 'just now' },
        ...items,
      ])
      const finish = (patch: Partial<CaptureItem>) => {
        setCaptures((items) =>
          items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        )
      }
      try {
        const result = await ingestUrls([url])
        if (result.assets.length) {
          const asset = result.assets[0]
          finish({ name: asset.label, thumbnail: asset.thumbnail, status: 'ready', error: undefined })
        } else if (result.duplicates.length) {
          finish({ status: 'ready', error: 'Already in the library' })
        } else {
          finish({ status: 'failed', error: result.failed[0]?.error ?? 'Capture failed' })
        }
        refreshLibrary()
      } catch (error) {
        finish({
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
    [refreshLibrary],
  )

  const answerAssets = useMemo(
    () => approvedAssets.filter((asset) => !isSuspect(asset)),
    [approvedAssets],
  )
  const assetKey = useMemo(() => answerAssets.map((asset) => asset.id).join(','), [answerAssets])
  const askedQuery = useMemo(
    () => originalClusterQuery(query, approvedAssets),
    [query, approvedAssets, namesVersion], // eslint-disable-line react-hooks/exhaustive-deps
  )
  // The sidecar answers with a group's own name; show the reader's.
  const namedResult = useMemo(() => {
    if (!result) return null
    const named = <T extends { id: string; name: string }>(group: T): T => ({
      ...group,
      name: clusterName(group.id, group.name),
    })
    return {
      ...result,
      winner: result.winner ? named(result.winner) : result.winner,
      runnerUp: result.runnerUp ? named(result.runnerUp) : null,
      alternatives: result.alternatives.map(named),
    }
  }, [result, namesVersion]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!query.trim()) {
      setResult(null)
      return
    }
    // One answer: the sidecar is authoritative when the library is real;
    // otherwise the local engine answers. Both the lit cluster and the panel
    // read whatever lands here.
    const local = () => setResult(buildClusterResult(askedQuery, answerAssets, regions))
    if (!sidecarActive) {
      local()
      return
    }
    // Answer immediately from the local engine, then let the sidecar replace it
    // in the same slot. The panel is never empty between query and response,
    // and the map and panel still read one object.
    local()
    let cancelled = false
    apiFetch<ClusterResult>('/api/v1/query', {
      method: 'POST',
      body: JSON.stringify({ query: askedQuery, approved_only: true }),
    })
      .then((r) => {
        if (!cancelled) setResult(r)
      })
      .catch(() => {
        if (!cancelled) local()
      })
    return () => {
      cancelled = true
    }
  }, [askedQuery, assetKey, sidecarActive, regions]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      // Store the choice, not the resolved value, so the OS setting keeps applying.
      const persisted: Partial<AppSettings> = { ...storedSettings }
      delete persisted.reducedMotion
      delete persisted.localOnly
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(persisted))
    } catch {
      // A blocked localStorage must not block the library.
    }
    document.documentElement.dataset.theme = storedSettings.darkMode ? 'dark' : 'light'
    document.documentElement.dataset.contrast = storedSettings.highContrast ? 'high' : 'normal'
  }, [storedSettings])

  useEffect(() => {
    if (settings.reducedMotion) {
      document.documentElement.dataset.reducedMotion = 'true'
    } else {
      delete document.documentElement.dataset.reducedMotion
    }
  }, [settings.reducedMotion])

  const sidecarRows = layoutQuery.data?.rows
  const layout = useMemo(() => {
    if (sidecarActive && sidecarRows && sidecarRows.length) return sidecarRows
    return computeLayout(allAssets)
  }, [sidecarActive, sidecarRows, allAssets])
  const sidecarEdges = edgesQuery.data?.items
  /** The links between these references and no others. */
  const edgesAmong = useCallback((assets: Asset[]) => {
    const ids = new Set(assets.map((asset) => asset.id))
    const fromSidecar = (sidecarEdges ?? []).filter((edge) => ids.has(edge.source) && ids.has(edge.target))
    if (sidecarActive && fromSidecar.length) {
      // Likeness edges exist only where CLIP embeddings do. Everything else is
      // joined by shared traits, so the field is never a cloud of isolated dots.
      const linked = new Set<string>()
      for (const edge of fromSidecar) {
        linked.add(edge.source)
        linked.add(edge.target)
      }
      const isolated = assets.filter((asset) => !linked.has(asset.id))
      const fill = isolated.length > 1 ? computeFacetEdges(isolated, 3) : []
      return [...fromSidecar, ...fill]
    }
    const fixture = computeEdges(assets)
    if (fixture.length) return fixture
    return sidecarActive ? computeFacetEdges(assets) : []
  }, [sidecarActive, sidecarEdges])
  const edges = useMemo(() => edgesAmong(allAssets), [edgesAmong, allAssets])
  const map = useMemo(() => {
    if (!sidecarActive) return { assets: approvedAssets, layout, edges }
    const ids = new Set(approvedAssets.map((asset) => asset.id))
    return {
      assets: approvedAssets,
      layout: layout.filter((row) => ids.has(row.assetId)),
      edges: edgesAmong(approvedAssets),
    }
  }, [sidecarActive, approvedAssets, layout, edges, edgesAmong])

  const renameRegion = useCallback((id: string, name: string) => {
    saveClusterName(id, name)
    setNamesVersion((value) => value + 1)
  }, [])

  const approveCapture = useCallback(
    (assetId: string) =>
      approveSuspect(assetId)
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ['assets'] })
          return null
        })
        .catch(() => UNREACHABLE),
    [queryClient],
  )

  const runQuery = useCallback((next: string) => {
    setQuery(next)
    setSelectedId(null)
  }, [])

  const clearQuery = useCallback(() => {
    setQuery('')
    setResult(null)
    setSelectedId(null)
  }, [])

  const selectNode = useCallback((assetId: string | null) => {
    setSelectedId(assetId)
  }, [])

  const setSettings = useCallback((next: Partial<AppSettings>) => {
    // reducedMotion is derived; a caller sets `motion` instead.
    const { reducedMotion: _derived, localOnly, ...choice } = next
    void _derived
    setSettingsState((current) => ({ ...current, ...choice }))
    if (localOnly === undefined) return
    // The switch moves only once the sidecar has saved it, so it never claims a
    // protection that is not in force.
    setLocalOnlyError(null)
    saveLocalOnly(localOnly)
      .then((saved) => setSettingsState((current) => ({ ...current, localOnly: saved })))
      .catch(() => setLocalOnlyError('Not saved. Fovica’s local service did not answer.'))
  }, [])

  const [tagEdits, setTagEdits] = useState<Record<string, TagFacets>>({})
  const [history, setHistory] = useState<Change[]>([])
  const remember = useCallback(
    (change: Change) => setHistory((current) => [...current.slice(1 - HISTORY_LIMIT), change]),
    [],
  )

  /** Show a review answer: the queue, and the tags the sidecar settled on. */
  const applyReview = useCallback(
    (queue: ReviewQueueResponse) => {
      setReviewItems(queue.items)
      setTagEdits((current) => ({ ...current, ...queue.facets }))
      queryClient.invalidateQueries({ queryKey: ['assets'] })
    },
    [queryClient],
  )

  const restore = useCallback(
    (undo: unknown[]) =>
      restoreReview(undo)
        .then((queue) => {
          applyReview(queue)
          return null
        })
        .catch(() => UNREACHABLE),
    [applyReview],
  )

  const retryReview = useCallback(
    (items: ReviewItem[]) => {
      const jobs = items.map((item) => item.jobId).filter((id): id is string => Boolean(id))
      if (!sidecarActive) {
        // The fixture has no job queue; dropping the rows is what a requeue looks like.
        setReviewItems((current) => current.filter((item) => !item.jobId || !jobs.includes(item.jobId)))
        return Promise.resolve(null)
      }
      return retryReviewJobs(jobs)
        .then((queue) => {
          setReviewItems(queue.items)
          return null
        })
        .catch(() => UNREACHABLE)
    },
    [sidecarActive],
  )

  /** Show the records at once, save them as one request, and put back any
      reference the library refused. Resolves with the first refusal and the
      records that were saved. */
  const applyTagRecords = useCallback(
    (
      records: TagEditRecord[],
    ): Promise<{ problem: string | null; saved: TagEditRecord[]; undo: Change['undo'] }> => {
      const write = (pick: (record: TagEditRecord) => string[], subset: TagEditRecord[]) =>
        setTagEdits((current) => {
          const next = { ...current }
          for (const record of subset) {
            next[record.assetId] = { ...next[record.assetId], [record.facet]: pick(record) }
          }
          return next
        })
      write((record) => record.after, records)
      const revert = () => {
        write((record) => record.before, records)
        return Promise.resolve(null)
      }
      if (!sidecarActive) return Promise.resolve({ problem: null, saved: records, undo: revert })
      return editReviewValue(records.flatMap(recordToChanges))
        .then((queue) => {
          setReviewItems(queue.items)
          queryClient.invalidateQueries({ queryKey: ['assets'] })
          const refused = new Set((queue.errors ?? []).map((error) => error.assetId))
          const failed = records.filter((record) => refused.has(record.assetId))
          if (failed.length) write((record) => record.before, failed)
          const first = queue.errors?.[0]
          return {
            problem: first ? `Not saved: ${first.error}` : null,
            saved: records.filter((record) => !refused.has(record.assetId)),
            undo: () => restore(queue.undo ?? []),
          }
        })
        .catch(() => {
          void revert()
          return { problem: UNREACHABLE, saved: [], undo: revert }
        })
    },
    [queryClient, restore, sidecarActive],
  )

  const currentAsset = useCallback(
    (assetId: string) => {
      const asset = allAssets.find((entry) => entry.id === assetId)
      return asset ? withTagEdits(asset, tagEdits[assetId]) : null
    },
    [allAssets, tagEdits],
  )

  const editTags = useCallback(
    (assetId: string, facet: FacetName, change: { add?: string; remove?: string }) => {
      const asset = currentAsset(assetId)
      if (!asset) return Promise.resolve('That reference is no longer in the library.')
      const record = planTagEdit(asset, facet, change)
      if (!record) return Promise.resolve(null)
      const value = change.add ?? change.remove ?? ''
      const label = `${change.add ? 'Added' : 'Removed'} ${valueLabel(facet, value)}`
      return applyTagRecords([record]).then(({ problem, saved, undo }) => {
        if (saved.length) remember({ label, assetId, undo })
        return problem
      })
    },
    [applyTagRecords, currentAsset, remember],
  )

  const judgeClaim = useCallback(
    (item: ReviewItem, verdict: 'accepted' | 'rejected') => {
      const asset = currentAsset(item.assetId)
      if (!item.facet || !asset) return Promise.resolve(null)
      const { assetId, facet, value } = item
      const label = `${verdict === 'accepted' ? 'Added' : 'Left out'} ${valueLabel(facet, value)}`
      if (!sidecarActive) {
        const record = verdict === 'accepted' ? planTagEdit(asset, facet, { add: value }) : null
        const show = (values: string[]) =>
          setTagEdits((current) => ({ ...current, [assetId]: { ...current[assetId], [facet]: values } }))
        if (record) show(record.after)
        setReviewItems((items) => items.filter((entry) => entry.id !== item.id))
        remember({
          label,
          assetId,
          undo: () => {
            if (record) show(record.before)
            setReviewItems((items) => [item, ...items])
            return Promise.resolve(null)
          },
        })
        return Promise.resolve(null)
      }
      return submitReviewVerdict([
        { assetId, facet, value, verdict, overrideFact: item.category === 'conflict' },
      ])
        .then((queue) => {
          applyReview(queue)
          const refused = queue.errors?.[0]
          if (refused) return `Not saved: ${refused.error}`
          remember({ label, assetId, undo: () => restore(queue.undo ?? []) })
          return null
        })
        .catch(() => UNREACHABLE)
    },
    [applyReview, currentAsset, remember, restore, sidecarActive],
  )

  // Read when a save runs, so an Undo built earlier still sees today's library.
  const assetsRef = useRef(allAssets)
  useEffect(() => {
    assetsRef.current = allAssets
  }, [allAssets])

  /** Checking a reference settles its open claims, so the queue follows it. */
  const writeDetails = useCallback(
    (assetId: string, details: AssetDetails): Promise<string | null> => {
      const asset = assetsRef.current.find((entry) => entry.id === assetId)
      if (!asset) return Promise.resolve('That reference is no longer in the library.')
      const show = (own: OwnDetails) => setOwnDetails((current) => ({ ...current, [assetId]: own }))
      show(withDetails(asset, details))
      if (!sidecarActive) return Promise.resolve(null)
      return saveAssetDetails(assetId, details)
        .then(() => {
          queryClient.invalidateQueries({ queryKey: ['assets'] })
          if (details.checked !== undefined) {
            fetchReviewQueue()
              .then((queue) => setReviewItems(queue.items))
              .catch(() => {
                // The change is saved; the next poll brings the queue.
              })
          }
          return null
        })
        .catch(() => {
          show(withDetails(asset, {}))
          return UNREACHABLE
        })
    },
    [queryClient, sidecarActive],
  )

  const saveDetails = useCallback(
    (assetId: string, details: AssetDetails) => {
      const asset = assetsRef.current.find((entry) => entry.id === assetId)
      if (!asset) return Promise.resolve('That reference is no longer in the library.')
      const next = withDetails(asset, details)
      const before: AssetDetails = {}
      if (next.label !== asset.label) before.label = asset.label
      if (next.note !== (asset.note ?? null)) before.note = asset.note ?? ''
      if (details.checked !== undefined && details.checked !== Boolean(asset.checkedAt)) {
        before.checked = Boolean(asset.checkedAt)
      }
      // Checking again still settles claims a later run added.
      if (!Object.keys(before).length && !details.checked) return Promise.resolve(null)
      const label =
        details.checked !== undefined
          ? `${details.checked ? 'Approved' : 'Unapproved'} ${asset.label}`
          : before.label !== undefined
            ? 'Changed the title'
            : 'Changed the note'
      return writeDetails(assetId, details).then((problem) => {
        if (!problem && Object.keys(before).length) {
          remember({
            label,
            assetId,
            undo: () => writeDetails(assetId, before),
          })
        }
        return problem
      })
    },
    [remember, writeDetails],
  )

  const deleteAssets = useCallback(
    (assetIds: string[]): Promise<string | null> => {
      const assets = assetsRef.current.filter((asset) => assetIds.includes(asset.id))
      if (!assets.length) return Promise.resolve('That reference is no longer in the library.')
      const ids = assets.map((asset) => asset.id)
      const hide = (on: boolean) =>
        setDeletedIds((current) => {
          const next = new Set(current)
          for (const id of ids) {
            if (on) next.add(id)
            else next.delete(id)
          }
          return next
        })
      const write = async (deleted: boolean): Promise<string | null> => {
        if (deleted) hide(true)
        if (sidecarActive) {
          try {
            await setDeleted(ids, deleted)
          } catch {
            if (deleted) hide(false)
            return UNREACHABLE
          }
          // Wait for the new list, so nothing flickers back or is missing.
          refreshLibrary()
          await queryClient.invalidateQueries({ queryKey: ['assets'] })
          fetchReviewQueue()
            .then((queue) => setReviewItems(queue.items))
            .catch(() => {
              // The change is saved; the next poll brings the queue.
            })
          hide(false)
        } else if (!deleted) hide(false)
        return null
      }
      return write(true).then((problem) => {
        if (!problem) {
          remember({
            label: ids.length === 1 ? `Deleted ${assets[0].label}` : `Deleted ${ids.length} references`,
            assetId: ids.length === 1 ? ids[0] : null,
            undo: () => write(false),
          })
        }
        return problem
      })
    },
    [queryClient, refreshLibrary, remember, sidecarActive],
  )

  const editTagsMany = useCallback(
    (assetIds: string[], facet: FacetName, change: { add?: string; remove?: string }) => {
      const assets = assetIds.map(currentAsset).filter((asset): asset is Asset => asset !== null)
      const { records, full } = planBatchTagEdit(assets, facet, change)
      if (!records.length) return Promise.resolve({ problem: null, changed: 0, full })
      const value = valueLabel(facet, change.add ?? change.remove ?? '')
      const count = `${records.length} reference${records.length === 1 ? '' : 's'}`
      const label = change.add ? `Added ${value} to ${count}` : `Removed ${value} from ${count}`
      return applyTagRecords(records).then(({ problem, saved, undo }) => {
        if (saved.length) remember({ label, assetId: null, undo })
        return { problem, changed: saved.length, full }
      })
    },
    [applyTagRecords, currentAsset, remember],
  )

  const lastEntry = history.at(-1) ?? null
  const undoChange = useCallback((): Promise<UndoOutcome> => {
    if (!lastEntry) return Promise.resolve({ problem: null, label: null, assetId: null })
    const { label, assetId, undo } = lastEntry
    setHistory((current) => current.filter((change) => change !== lastEntry))
    return undo().then((problem) => {
      // Not put back, so it can be tried again.
      if (problem) setHistory((current) => [...current, lastEntry])
      return { problem, label, assetId }
    })
  }, [lastEntry])
  const lastChange = useMemo(() => (lastEntry ? { label: lastEntry.label } : null), [lastEntry])

  const retryCapture = useCallback(
    (id: string) => {
      const capture = captures.find((item) => item.id === id)
      if (!capture) return
      setCaptures((items) => items.filter((item) => item.id !== id))
      if (capture.sourceUrl) {
        void captureUrl(capture.sourceUrl)
      } else if (capture.sourcePath) {
        void importPaths([capture.sourcePath])
      }
    },
    [captures, captureUrl, importPaths],
  )
  const addCapture = useCallback((capture: CaptureItem) => {
    setCaptures((items) => [capture, ...items])
  }, [])

  const value: MapStateValue = {
    allAssets,
    approvedAssets,
    map,
    layout,
    edges,
    regions,
    isFixture: fixtureActive,
    libraryEmpty,
    libraryLoading,
    query,
    askedQuery,
    result: namedResult,
    selectedId,
    hoveredId,
    settings,
    reviewItems,
    captures,
    enrichment,
    runQuery,
    clearQuery,
    selectNode,
    hoverNode: setHoveredId,
    renameRegion,
    approveCapture,
    libraryUnreachable,
    setSettings,
    localOnlyError,
    judgeClaim,
    retryReview,
    saveDetails,
    tagEdits,
    editTags,
    editTagsMany,
    deleteAssets,
    lastChange,
    undoChange,
    retryCapture,
    addCapture,
    importPaths,
    captureUrl,
  }

  return <MapStateContext.Provider value={value}>{children}</MapStateContext.Provider>
}

export function useMapState(): MapStateValue {
  const context = useContext(MapStateContext)
  if (!context) throw new Error('useMapState must be used inside MapStateProvider')
  return context
}
