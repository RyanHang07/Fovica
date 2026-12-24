import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { FACET_DEFS, valueLabel } from './data/mock'
import { useMapState } from './state/MapState'
import { Reviewer, type ReviewScope, type ReviewState } from './review/Reviewer'
import { openClaims } from './review/claims'
import { CaptureInbox } from './capture/CaptureInbox'
import { Settings } from './settings/Settings'
import { AssetDetail } from './asset/AssetDetail'
import { withTagEdits } from './asset/tags'
import { AnswerCard } from './answer/AnswerCard'
import { FieldCanvas } from './field/FieldCanvas'
import { Controller } from './field/Controller'
import { FieldPanel } from './field/FieldPanel'
import { BatchTagBar } from './field/BatchTagBar'
import { FirstRun } from './firstrun/FirstRun'
import {
  AuditPage,
  ClustersPage,
  LibraryPage,
  isExpandedPage,
  type LibraryStatus,
  type NavPage,
} from './field/Pages'
import { readLibrarySort, storeLibrarySort } from './lib/librarySort'
import { assetKind, countKinds, shuffleRank, type KindFilter } from './field/kind'
import { buildSearchIndex, searchAssets } from './field/search'
import { fetchSimilar, writeBackup, type IngestResponse } from './data/client'
import { stageEntrance, type Entrance } from './lib/entrance'
import { UpdateToast } from './lib/UpdateToast'
import { watchForUpdates } from './lib/updates'
import { ConfirmDelete } from './lib/ConfirmDelete'
import { useAssetAnalysis } from './data/hooks'
import { isTauri } from './lib/platform'
import { restartSidecar, useSidecarInfo } from './lib/sidecar'
import { loadClusterNames } from './lib/clusterNames'
import type { Asset, FacetName } from './types'
import './field/field.css'

function describeImport(result: IngestResponse): string {
  const parts: string[] = []
  if (result.assets.length) parts.push(`${result.assets.length} imported`)
  if (result.assets.some((asset) => !asset.checkedAt)) parts.push('waiting on Approve')
  if (result.duplicates.length) parts.push(`${result.duplicates.length} already here`)
  if (result.failed.length) parts.push(`${result.failed.length} failed`)
  return parts.join(' · ') || 'Nothing to import'
}

/** New contents start as the window settles (see the timings in field.css). */
const ENTRANCE_AFTER_MS = 360

/** Controls a press during a page transition is handed to once it ends. */
const TRANSITION_CLICK_TARGETS =
  'button, a[href], summary, label, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"]'

/** Pages where typing filters in place instead of returning to Search. */
const SEARCHABLE_PAGES = new Set<NavPage>(['search', 'library', 'clusters'])

function Shell() {
  const {
    allAssets,
    approvedAssets,
    map,
    edges,
    regions,
    isFixture,
    libraryEmpty,
    libraryLoading,
    query,
    result,
    selectedId,
    hoveredId,
    settings,
    reviewItems,
    captures,
    enrichment,
    runQuery,
    clearQuery,
    selectNode,
    hoverNode,
    renameRegion,
    approveCapture,
    libraryUnreachable,
    askedQuery,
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
    importPaths,
    captureUrl,
  } = useMapState()

  const [draft, setDraft] = useState(query)
  const [toast, setToast] = useState<string | null>(null)
  // A toast that reports a saved change offers Undo, and stays long enough to use it.
  const [toastUndo, setToastUndo] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set())
  const selectionAnchor = useRef<string | null>(null)
  const [detailAssetId, setDetailAssetId] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [kind, setKind] = useState<KindFilter>('all')
  const [libraryStatus, setLibraryStatus] = useState<LibraryStatus>('all')
  const [shuffleSeed, setShuffleSeed] = useState(0)
  const [resetKey, setResetKey] = useState(0)
  const [navPage, setNavPage] = useState<NavPage>('search')
  const [librarySort, setLibrarySort] = useState(readLibrarySort)
  const [panelInset, setPanelInset] = useState(0)
  const [answerOpen, setAnswerOpen] = useState(true)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [reviewScope, setReviewScope] = useState<ReviewScope>('waiting')
  const panelSlotRef = useRef<HTMLDivElement>(null)
  // Read by handlers that run outside React's render (Escape, search typing).
  const navPageRef = useRef(navPage)
  const transitionRef = useRef<ViewTransition | null>(null)
  const entranceRef = useRef<Entrance | null>(null)
  useLayoutEffect(() => {
    navPageRef.current = navPage
  }, [navPage])

  const expanded = isExpandedPage(navPage)
  const sidecar = useSidecarInfo()
  useEffect(watchForUpdates, [])
  const serviceDown =
    sidecar.status === 'failed' || (sidecar.status === 'external' && libraryUnreachable)

  useEffect(() => {
    setDraft(query)
    if (query.trim()) setAnswerOpen(true)
  }, [query])

  // Search is live: the field lights as the word settles. The local engine
  // answers immediately, and the sidecar replaces it in the same slot.
  useEffect(() => {
    const text = draft.trim()
    if (text === query.trim()) return
    const timer = window.setTimeout(() => {
      if (text) runQuery(text)
      else clearQuery()
    }, 320)
    return () => window.clearTimeout(timer)
  }, [draft, query, runQuery, clearQuery])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(
      () => {
        setToast(null)
        setToastUndo(false)
      },
      toastUndo ? 6000 : 2800,
    )
    return () => window.clearTimeout(timer)
  }, [toast, toastUndo])

  const say = useCallback((text: string, undo = false) => {
    setToast(text)
    setToastUndo(undo)
  }, [])

  const undo = useCallback(() => {
    void undoChange().then(({ problem, label, assetId }) => {
      // Reviewing goes back to the reference, so what was undone is in view.
      if (assetId && !problem) setReviewId(assetId)
      if (problem) say(problem)
      else if (label) say(`Undone: ${label.charAt(0).toLowerCase()}${label.slice(1)}`)
    })
  }, [undoChange, say])

  // Ctrl+Z (Cmd+Z) undoes the last saved change, unless a text box has its own
  // text to undo.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      if (!lastChange) return
      const target = event.target as HTMLElement | null
      const field = target?.closest('input, textarea, select, [contenteditable="true"]')
      if (field && !(field instanceof HTMLInputElement && field.role === 'combobox' && !field.value)) return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lastChange, undo])

  // The scene centres the cloud in the space the window leaves free, so it
  // needs the window's real width rather than a copy of the CSS clamp.
  useEffect(() => {
    const slot = panelSlotRef.current
    if (!slot) return
    const measure = () => {
      const panel = slot.querySelector('.fld-panel')
      if (!panel || getComputedStyle(panel).display === 'none') {
        setPanelInset(0)
        return
      }
      setPanelInset(Math.max(0, Math.round(window.innerWidth - panel.getBoundingClientRect().left)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    const panel = slot.querySelector('.fld-panel')
    if (panel) observer.observe(panel)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  /**
   * Change page. When the change crosses between the side window and a
   * takeover page, the DOM swap runs inside a view transition, in three steps:
   * the old contents clear, the empty window changes size over a still map, and
   * the new contents rise in one after another. Content renders once in its
   * final layout; nothing reflows per frame.
   */
  const goToPage = useCallback(
    (page: NavPage) => {
      const apply = () => {
        setDetailAssetId(null)
        setMenuOpen(false)
        setNavPage(page)
      }
      const crosses = isExpandedPage(page) !== isExpandedPage(navPageRef.current)
      const canAnimate =
        crosses &&
        !settings.reducedMotion &&
        typeof document.startViewTransition === 'function' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!canAnimate) {
        apply()
        return
      }
      entranceRef.current?.finish()
      const transition = document.startViewTransition(() => {
        flushSync(apply)
        const panel = panelSlotRef.current?.querySelector<HTMLElement>('.fld-panel')
        entranceRef.current = panel ? stageEntrance(panel, ENTRANCE_AFTER_MS) : null
      })
      transitionRef.current = transition
      // Read when it settles: the update above has run by then.
      transition.ready.then(
        () => entranceRef.current?.play(),
        () => entranceRef.current?.finish(),
      )
      void transition.finished.finally(() => {
        if (transitionRef.current === transition) transitionRef.current = null
      })
    },
    [settings.reducedMotion],
  )

  // While a page transition runs, its overlay takes every click (the target is
  // the page root), so a click on the new page was lost for about half a
  // second. A press now ends the animation at once and is handed to the
  // control under the pointer, which the DOM already shows in its final place.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const transition = transitionRef.current
      if (!transition || event.button !== 0) return
      if (event.target !== document.documentElement) return
      const { clientX, clientY, ctrlKey, shiftKey, metaKey, altKey } = event
      transition.skipTransition()
      entranceRef.current?.finish()
      void transition.finished
        .catch(() => {})
        .then(() => {
          const hit = document.elementFromPoint(clientX, clientY)
          if (!(hit instanceof HTMLElement)) return
          const field = hit.closest<HTMLElement>('input, textarea, select, [contenteditable="true"]')
          if (field) {
            field.focus()
            return
          }
          // A real click event, so Ctrl, Shift and Cmd still pick tiles.
          hit.closest<HTMLElement>(TRANSITION_CLICK_TARGETS)?.dispatchEvent(
            new MouseEvent('click', {
              bubbles: true,
              cancelable: true,
              view: window,
              clientX,
              clientY,
              ctrlKey,
              shiftKey,
              metaKey,
              altKey,
            }),
          )
        })
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  // Escape steps back one level: the menu, an open reference, then a takeover page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (menuOpen) {
        setMenuOpen(false)
        return
      }
      // An open reference handles its own Escape (it also cancels an edit).
      if (detailAssetId) return
      if (selecting) {
        setSelecting(false)
        return
      }
      if (isExpandedPage(navPageRef.current)) goToPage('search')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen, detailAssetId, goToPage, selecting])

  // Approve walks the library in its own order: what waits (never approved, or
  // a later run has questions), only the questions, or what is approved.
  const claims = useMemo(() => openClaims(reviewItems, allAssets), [reviewItems, allAssets])
  const failedReview = useMemo(() => reviewItems.filter((item) => item.category === 'failed'), [reviewItems])
  const reviewState = useCallback(
    (asset: Asset): ReviewState =>
      !asset.checkedAt ? 'waiting' : claims.has(asset.id) ? 'unsure' : 'approved',
    [claims],
  )
  const approvedCount = useMemo(
    () => allAssets.filter((asset) => reviewState(asset) === 'approved').length,
    [allAssets, reviewState],
  )
  const inScope = useCallback(
    (asset: Asset) =>
      reviewScope === 'unsure'
        ? claims.has(asset.id)
        : (reviewState(asset) === 'approved') === (reviewScope === 'approved'),
    [claims, reviewScope, reviewState],
  )
  const reviewAsset = useMemo(() => {
    const found = allAssets.find((asset) => asset.id === reviewId) ?? allAssets.find(inScope)
    return found ? withTagEdits(found, tagEdits[found.id]) : null
  }, [allAssets, inScope, reviewId, tagEdits])
  // Stay on this one until the reader moves on, even once its last open tag
  // is settled.
  if (navPage === 'approve' && reviewAsset && reviewAsset.id !== reviewId) setReviewId(reviewAsset.id)
  /** The next reference to look at after this one, going round at the end. */
  const reviewAfter = useCallback(
    (from: string | null, direction: -1 | 1 = 1): Asset | null => {
      const count = allAssets.length
      const start = allAssets.findIndex((asset) => asset.id === from)
      for (let offset = 1; offset < count; offset += 1) {
        const asset = allAssets[(start + direction * offset + count * 2) % count]
        // Going back also shows what was just approved.
        if (inScope(asset) || (direction < 0 && reviewScope === 'waiting')) return asset
      }
      return null
    },
    [allAssets, inScope, reviewScope],
  )
  const reviewNext = useMemo(() => reviewAfter(reviewAsset?.id ?? null), [reviewAfter, reviewAsset])
  const reviewStep = useCallback(
    (direction: -1 | 1) => {
      const next = reviewAfter(reviewAsset?.id ?? null, direction)
      if (next) setReviewId(next.id)
      // Nothing left past one that no longer belongs here: say so.
      else if (reviewAsset && !inScope(reviewAsset)) setReviewId(null)
    },
    [inScope, reviewAfter, reviewAsset],
  )
  const approveReference = useCallback(() => {
    if (!reviewAsset) return
    setReviewId(reviewNext?.id ?? null)
    void saveDetails(reviewAsset.id, { checked: true }).then((problem) => {
      if (!problem) {
        say(`Approved ${reviewAsset.label}`, true)
        return
      }
      say(problem)
      setReviewId(reviewAsset.id)
    })
  }, [reviewAsset, reviewNext, saveDetails, say])
  /** It stays on screen, now shown as waiting. */
  const unapproveReference = useCallback(() => {
    if (!reviewAsset) return
    setReviewId(reviewAsset.id)
    void saveDetails(reviewAsset.id, { checked: false }).then((problem) =>
      problem ? say(problem) : say(`Unapproved ${reviewAsset.label}`, true),
    )
  }, [reviewAsset, saveDetails, say])
  const inboxCount = captures.filter(
    (item) => item.status === 'needs-review' || item.status === 'failed',
  ).length
  const foundDetail = allAssets.find((asset) => asset.id === detailAssetId) ?? null
  const detailAsset = foundDetail ? withTagEdits(foundDetail, tagEdits[foundDetail.id]) : null
  // Real records show the recorded agent run; the fixture keeps its own copy.
  const analysisQuery = useAssetAnalysis(detailAsset?.id ?? null, !isFixture)
  const detailAnalysis = isFixture
    ? undefined
    : analysisQuery.isError
      ? null
      : analysisQuery.data
  const [focusTagsKey, setFocusTagsKey] = useState(0)

  const kindCounts = useMemo(() => countKinds(approvedAssets), [approvedAssets])

  // Local search across names, summaries, regions and facet values: the query
  // is the intersection of the per-word inverted index, so matches surface in
  // the panel and the field at once.
  const searchIndex = useMemo(() => buildSearchIndex(approvedAssets), [approvedAssets])
  const matches = useMemo(() => {
    const text = askedQuery.trim()
    const found = text ? searchAssets(searchIndex, text) : approvedAssets
    return found.filter((asset) => kind === 'all' || assetKind(asset) === kind)
  }, [approvedAssets, searchIndex, kind, askedQuery])

  // Side window: a stable shuffle so the mosaic doesn't read as a ranking.
  const panelAssets = useMemo(
    () =>
      matches
        .map((asset) => ({ asset, rank: shuffleRank(asset.id, shuffleSeed) }))
        .sort((l, r) => l.rank - r.rank || (l.asset.id < r.asset.id ? -1 : 1))
        .map((entry) => entry.asset),
    [matches, shuffleSeed],
  )

  const statusCounts = useMemo(() => {
    const counts: Record<LibraryStatus, number> = {
      all: matches.length,
      new: 0,
      enriched: 0,
      review: 0,
      failed: 0,
    }
    for (const asset of matches) counts[asset.status ?? 'new'] += 1
    return counts
  }, [matches])

  // Library page: the user picks the order and can narrow by import status.
  const libraryAssets = useMemo(() => {
    const filtered =
      libraryStatus === 'all'
        ? matches
        : matches.filter((asset) => (asset.status ?? 'new') === libraryStatus)
    if (librarySort === 'shuffled') {
      const allowed = new Set(filtered)
      return panelAssets.filter((asset) => allowed.has(asset))
    }
    if (librarySort === 'recent') return [...filtered].sort((l, r) => r.index - l.index)
    return filtered
  }, [libraryStatus, librarySort, matches, panelAssets])

  // Approving would rebuild the map for every reference while it is out of
  // sight, so it catches up on leaving that page.
  const [shownMap, setShownMap] = useState(map)
  if (navPage !== 'approve' && shownMap !== map) setShownMap(map)
  const onMap = useMemo(() => new Set(shownMap.assets.map((asset) => asset.id)), [shownMap])
  const litIds = useMemo(
    () => new Set((result?.memberIds ?? []).filter((id) => onMap.has(id))),
    [result, onMap],
  )
  const mapRegion = useMemo(() => {
    const region = result?.winnerRegion ?? null
    return shownMap.assets.some((asset) => asset.region === region && litIds.has(asset.id)) ? region : null
  }, [result, shownMap, litIds])

  // The open reference steps through the list it was opened from, so tagging
  // a batch never means going back to the grid between items.
  const stepIds = useMemo(() => {
    if (navPage === 'approve') return allAssets.map((asset) => asset.id)
    if (navPage === 'library') return libraryAssets.map((asset) => asset.id)
    return panelAssets.map((asset) => asset.id)
  }, [navPage, allAssets, libraryAssets, panelAssets])
  const stepIndex = detailAssetId ? stepIds.indexOf(detailAssetId) : -1
  const stepTo = (offset: number) => {
    const id = stepIds[stepIndex + offset]
    if (!id) return
    setDetailAssetId(id)
    selectNode(id)
    if (navPage === 'approve') setReviewId(id)
  }

  // Picking references for a batch change. Shift-click picks the run from the
  // last pick, in the order the Library shows them.
  const toggleSelect = useCallback(
    (assetId: string, range: boolean) => {
      setSelecting(true)
      // Read the anchor now: the updater below may run after it moves.
      const anchor = selectionAnchor.current
      setSelection((current) => {
        const next = new Set(current)
        if (range && anchor && anchor !== assetId) {
          const order = libraryAssets.map((asset) => asset.id)
          const from = order.indexOf(anchor)
          const to = order.indexOf(assetId)
          if (from >= 0 && to >= 0) {
            for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id)
            return next
          }
        }
        if (next.has(assetId)) next.delete(assetId)
        else next.add(assetId)
        return next
      })
      selectionAnchor.current = assetId
    },
    [libraryAssets],
  )
  const setSelectingMode = useCallback((on: boolean) => {
    setSelecting(on)
    if (!on) {
      setSelection(new Set())
      selectionAnchor.current = null
    }
  }, [])
  const selectedAssets = useMemo(
    () =>
      allAssets
        .filter((asset) => selection.has(asset.id))
        .map((asset) => withTagEdits(asset, tagEdits[asset.id])),
    [allAssets, selection, tagEdits],
  )
  /** Delete references and close what showed them. Undo is in the toast. */
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const removeAssets = (ids: string[]) => {
    const gone = new Set(ids)
    const only = ids.length === 1 ? allAssets.find((asset) => asset.id === ids[0]) : undefined
    if (reviewAsset && gone.has(reviewAsset.id)) setReviewId(reviewNext?.id ?? null)
    if (detailAssetId && gone.has(detailAssetId)) setDetailAssetId(null)
    if (selectedId && gone.has(selectedId)) selectNode(null)
    setSelection((current) => new Set([...current].filter((id) => !gone.has(id))))
    if (selectionAnchor.current && gone.has(selectionAnchor.current)) selectionAnchor.current = null
    void deleteAssets(ids).then((problem) => {
      if (problem) say(problem)
      else say(only ? `Deleted ${only.label}` : `Deleted ${ids.length} references`, true)
    })
  }
  const reportBatch = useCallback(
    (
      facet: FacetName,
      change: { add?: string; remove?: string },
      outcome: { problem: string | null; changed: number; full: number },
    ) => {
      if (outcome.problem) {
        say(outcome.problem, outcome.changed > 0)
        return
      }
      const label = valueLabel(facet, change.add ?? change.remove ?? '')
      const facetLabel = (FACET_DEFS.find((entry) => entry.name === facet)?.label ?? facet).toLowerCase()
      const count = (n: number) => `${n} reference${n === 1 ? '' : 's'}`
      const skipped = outcome.full ? `Skipped ${count(outcome.full)} whose ${facetLabel} is full.` : ''
      if (!outcome.changed) {
        say(
          change.remove
            ? 'Nothing to remove.'
            : outcome.full
              ? `${label} wasn't added. ${skipped}`
              : `Every selected reference already has ${label}.`,
        )
        return
      }
      const done = change.add
        ? `Added ${label} to ${count(outcome.changed)}.`
        : `Removed ${label} from ${count(outcome.changed)}.`
      say(skipped ? `${done} ${skipped}` : done, true)
    },
    [say],
  )

  // T on a selected node opens it with the cursor in the tag box.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 't' || event.defaultPrevented) return
      if (event.altKey || event.ctrlKey || event.metaKey || detailAssetId || !selectedId) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      setDetailAssetId(selectedId)
      setFocusTagsKey((value) => value + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailAssetId, selectedId])

  // Clicking a reference opens its detail in the window, on whatever page is
  // showing, and selects it on the map.
  const selectItem = useCallback(
    (assetId: string | null) => {
      selectNode(assetId)
      setDetailAssetId(assetId)
    },
    [selectNode],
  )

  const handleSearch = useCallback(
    (value: string) => {
      setDraft(value)
      setDetailAssetId(null)
      setAnswerOpen(true)
      if (!SEARCHABLE_PAGES.has(navPageRef.current)) goToPage('search')
    },
    [goToPage],
  )

  const clearSearch = useCallback(() => {
    setDraft('')
    setDetailAssetId(null)
    setAnswerOpen(true)
    clearQuery()
  }, [clearQuery])

  // A facet chip appends its value to the typed query, so the answer narrows in
  // place instead of opening a second input or a client-only filter.
  const refineAnswer = useCallback(
    (text: string) => {
      const base = draft.trim()
      const already = base.toLowerCase().includes(text.toLowerCase())
      setDraft(base ? (already ? base : `${base} ${text}`) : text)
      setAnswerOpen(true)
      if (!SEARCHABLE_PAGES.has(navPageRef.current)) goToPage('search')
    },
    [draft, goToPage],
  )

  // Clicking a cluster runs its name as the query and shows the answer on
  // Search, so the field, search box and visible page never disagree.
  const askCluster = useCallback(
    (name: string) => {
      setDraft(name)
      setDetailAssetId(null)
      setAnswerOpen(true)
      runQuery(name)
      goToPage('search')
    },
    [goToPage, runQuery],
  )

  const browseFiles = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({
        multiple: true,
        filters: [
          { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'tiff', 'bmp'] },
          { name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] },
          { name: 'PDFs', extensions: ['pdf'] },
        ],
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      const result = await importPaths(paths)
      setToast(describeImport(result))
    } catch (e) {
      setToast(`Import failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Desktop drop and clipboard. Tauri hands us real paths; the browser build
  // still supports the same paste flow for paths and URLs.
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let disposed = false

    const setup = async () => {
      if (!isTauri()) return
      try {
        const { getCurrentWebview } = await import('@tauri-apps/api/webview')
        const stop = await getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type !== 'drop') return
          const paths = event.payload.paths ?? []
          if (!paths.length) return
          void importPaths(paths).then((result) => setToast(describeImport(result)))
        })
        if (disposed) stop()
        else unlisten = stop
      } catch {
        // No drag-drop bridge outside the desktop shell.
      }
    }
    void setup()

    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      const files = Array.from(event.clipboardData?.files ?? [])
      const paths = files
        .map((file) => (file as File & { path?: string }).path)
        .filter((path): path is string => Boolean(path))
      if (paths.length) {
        event.preventDefault()
        void importPaths(paths).then((result) => setToast(describeImport(result)))
        return
      }
      const text = event.clipboardData?.getData('text/plain')?.trim() ?? ''
      if (!text) return
      if (/^https?:\/\//i.test(text)) {
        event.preventDefault()
        void captureUrl(text)
        return
      }
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      if (
        lines.length &&
        lines.every((line) =>
          /\.(png|jpe?g|webp|gif|tiff?|bmp|pdf|ttf|otf|woff2?)$/i.test(line),
        )
      ) {
        event.preventDefault()
        void importPaths(lines).then((result) => setToast(describeImport(result)))
      }
    }

    window.addEventListener('paste', onPaste)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('paste', onPaste)
    }
  }, [importPaths, captureUrl])

  /** Resolves to what happened, or null when no folder was picked. */
  const exportBackup = async (): Promise<string | null> => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const directory = await open({ directory: true, title: 'Choose where to save the backup' })
    if (typeof directory !== 'string') return null
    const saved = await writeBackup(directory, { ...settings, clusterNames: loadClusterNames() })
    return `Saved ${saved.assets} references and ${saved.files} files to ${saved.folder}`
  }

  const tiles = { selectedId, onSelect: selectItem, onHover: hoverNode }

  const answer =
    result && !detailAsset && !expanded ? (
      <AnswerCard
        result={result}
        assets={approvedAssets}
        onOpen={selectItem}
        onRefine={refineAnswer}
        onRename={renameRegion}
        onHide={() => setAnswerOpen(false)}
      />
    ) : null

  // Everything still waits on Approve, so there is nothing else to show yet.
  const allWaiting = !libraryLoading && allAssets.length > 0 && approvedAssets.length === 0
  const waiting = (
    <div className="fld-panel-empty fld-waiting">
      <p>
        {allAssets.length === 1 ? 'One reference is' : `${allAssets.length} references are`} waiting. Approve
        them to fill your library.
      </p>
      <button type="button" onClick={() => goToPage('approve')}>
        Approve
      </button>
    </div>
  )
  const waitingPage = allWaiting ? <section className="fld-page">{waiting}</section> : null

  const firstRunPage = libraryEmpty ? (
    <div className="fld-page fld-page--firstrun">
      <div className="fld-page-scroll">
        <FirstRun
          variant="page"
          onAdd={() => void browseFiles()}
          onAsk={() => goToPage('search')}
          engineStatus={sidecar.status}
          engineError={sidecar.error}
        />
      </div>
    </div>
  ) : null

  const firstRunPanel = libraryEmpty ? (
    <FirstRun
      variant="panel"
      onAdd={() => void browseFiles()}
      onAsk={() => goToPage('search')}
      engineStatus={sidecar.status}
      engineError={sidecar.error}
    />
  ) : allWaiting ? (
    waiting
  ) : undefined

  const page =
    navPage === 'library' ? (
      firstRunPage ?? waitingPage ?? (
        <LibraryPage
          assets={libraryAssets}
          total={approvedAssets.length}
          kind={kind}
          counts={kindCounts}
          onKind={setKind}
          status={libraryStatus}
          statusCounts={statusCounts}
          onStatus={setLibraryStatus}
          sort={librarySort}
          onSort={(sort) => {
            setLibrarySort(sort)
            storeLibrarySort(sort)
          }}
          searchText={query}
          onClearSearch={clearSearch}
          selecting={selecting}
          onSelecting={setSelectingMode}
          selection={selection}
          onToggleSelect={toggleSelect}
          batchBar={
            <BatchTagBar
              assets={selectedAssets}
              total={libraryAssets.length}
              onSelectAll={() => setSelection(new Set(libraryAssets.map((asset) => asset.id)))}
              onClear={() => {
                setSelection(new Set())
                selectionAnchor.current = null
              }}
              onDone={() => setSelectingMode(false)}
              onDelete={() => setDeleting(selectedAssets.map((asset) => asset.id))}
              onAdd={(facet, value) =>
                void editTagsMany([...selection], facet, { add: value }).then((outcome) =>
                  reportBatch(facet, { add: value }, outcome),
                )
              }
              onRemove={(facet, value) =>
                void editTagsMany([...selection], facet, { remove: value }).then((outcome) =>
                  reportBatch(facet, { remove: value }, outcome),
                )
              }
            />
          }
          {...tiles}
        />
      )
    ) : navPage === 'clusters' ? (
      firstRunPage ?? waitingPage ?? (
        <ClustersPage
          regions={regions}
          assets={matches}
          litRegion={result?.winnerRegion ?? null}
          onAsk={askCluster}
          {...tiles}
        />
      )
    ) : navPage === 'upload' ? (
      <CaptureInbox
        captures={captures}
        onRetry={retryCapture}
        onCaptureUrl={(url) => {
          void captureUrl(url)
          setToast('Capturing URL')
        }}
        onBrowse={browseFiles}
      />
    ) : navPage === 'approve' ? (
      firstRunPage ?? (
        <Reviewer
          asset={reviewAsset}
          state={reviewAsset ? reviewState(reviewAsset) : 'waiting'}
          claims={(reviewAsset && claims.get(reviewAsset.id)) || []}
          upcoming={reviewNext}
          approved={approvedCount}
          total={allAssets.length}
          scope={reviewScope}
          unsureCount={claims.size}
          onScope={(scope) => {
            setReviewScope(scope)
            setReviewId(null)
          }}
          failed={failedReview}
          onRetry={(items) =>
            void retryReview(items).then((problem) => say(problem ?? 'Queued for the next agent batch'))
          }
          onApprove={approveReference}
          onUnapprove={unapproveReference}
          onStep={reviewStep}
          onUndo={undo}
          undoLabel={lastChange?.label ?? null}
          onSave={saveDetails}
          onEditTags={(facet, change) =>
            reviewAsset ? editTags(reviewAsset.id, facet, change) : Promise.resolve(null)
          }
          onJudge={judgeClaim}
          onApproveCapture={() => {
            if (reviewAsset) void approveCapture(reviewAsset.id).then((problem) => say(problem ?? 'Now used in answers'))
          }}
          onOpen={() => reviewAsset && setDetailAssetId(reviewAsset.id)}
          onDelete={() => reviewAsset && setDeleting([reviewAsset.id])}
          reducedMotion={settings.reducedMotion}
        />
      )
    ) : navPage === 'audit' ? (
      firstRunPage ?? (
        <AuditPage assets={allAssets} edges={edges} enrichment={enrichment} onSelect={selectItem} />
      )
    ) : navPage === 'settings' ? (
      <Settings
        settings={settings}
        facets={FACET_DEFS}
        onChange={setSettings}
        onExport={exportBackup}
        localOnlyError={localOnlyError}
      />
    ) : null

  return (
    <div
      className={`fv-app fv-app--field${expanded ? ' is-expanded' : ''}${expanded && (detailAsset || (navPage === 'approve' && reviewAsset)) ? ' is-reading' : ''}${libraryEmpty || allWaiting ? ' is-empty' : ''}${settings.cornerMap ? '' : ' is-cornerless'}`}
    >
      <a className="fv-skip-link" href="#fovica-main">
        Skip to the field
      </a>

      <main className="fld-main" id="fovica-main">
        {settings.ambient ? (
          <div className="fld-ambient" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        ) : null}
        <FieldCanvas
          assets={shownMap.assets}
          layout={shownMap.layout}
          edges={shownMap.edges}
          litIds={litIds}
          selectedId={selectedId}
          hoveredId={hoveredId}
          reducedMotion={settings.reducedMotion}
          darkMode={settings.darkMode}
          edgeBrightness={settings.edgeBrightness}
          onSelect={selectItem}
          onHover={hoverNode}
          resetKey={resetKey}
          compact={expanded}
          insetRight={panelInset}
          queryRegion={mapRegion}
        />
        <div className="fld-vignette" aria-hidden="true" />
        {isFixture ? (
          <div className="fv-fixture-banner" role="status">
            <span className="fv-fixture-dot" aria-hidden="true" />
            Synthetic demo data · not your library
          </div>
        ) : null}
        {expanded ? (
          <button
            type="button"
            className="fld-preview-return"
            aria-label="Back to the map"
            title="Back to the map"
            onClick={() => goToPage('search')}
          />
        ) : null}
      </main>

      <div ref={panelSlotRef} className="fld-panel-slot">
        <FieldPanel
          header={
            <Controller
              total={approvedAssets.length}
              groups={regions.length}
              result={result}
              menuOpen={menuOpen}
              onMenuOpen={setMenuOpen}
              navPage={navPage}
              onNavPage={goToPage}
              inboxCount={inboxCount}
              reviewCount={claims.size + failedReview.length}
              onImport={browseFiles}
              darkMode={settings.darkMode}
              onTheme={() => setSettings({ darkMode: !settings.darkMode })}
            />
          }
          navPage={navPage}
          onNavPage={goToPage}
          expanded={expanded}
          onBack={() => goToPage('search')}
          searchValue={draft}
          onSearch={handleSearch}
          onClearSearch={clearSearch}
          detail={
            detailAsset ? (
              <AssetDetail
                asset={detailAsset}
                onClose={() => setDetailAssetId(null)}
                onDelete={() => setDeleting([detailAsset.id])}
                onFindSimilar={async () => {
                  setDetailAssetId(null)
                  selectNode(detailAsset.id)
                  try {
                    const similar = await fetchSimilar(detailAsset.label, 20)
                    setToast(`Found ${similar.items.length} visually similar references`)
                  } catch {
                    setToast(`${detailAsset.label} selected. Its nearest edges explain the likeness.`)
                  }
                }}
                onApproveCapture={() =>
                  void approveCapture(detailAsset.id).then((problem) =>
                    setToast(problem ?? 'Now used in answers'),
                  )
                }
                claims={claims.get(detailAsset.id) ?? []}
                onJudge={judgeClaim}
                onSave={saveDetails}
                onEditTags={editTags}
                onPrev={stepIndex > 0 ? () => stepTo(-1) : undefined}
                onNext={stepIndex >= 0 && stepIndex < stepIds.length - 1 ? () => stepTo(1) : undefined}
                position={stepIndex >= 0 ? `${stepIndex + 1} of ${stepIds.length}` : undefined}
                focusTagsKey={focusTagsKey}
                onUndoTags={() => undoChange().then(({ problem }) => problem)}
                isFixture={isFixture}
                analysis={detailAnalysis}
              />
            ) : null
          }
          page={page}
          answer={answer}
          answerVisible={answerOpen}
          onAnswerReopen={() => setAnswerOpen(true)}
          assets={panelAssets}
          total={approvedAssets.length}
          kind={kind}
          counts={kindCounts}
          onKind={setKind}
          onShuffle={() => setShuffleSeed((value) => value + 1)}
          searchText={query}
          firstRun={firstRunPanel}
          loading={libraryLoading}
          {...tiles}
        />
      </div>

      {!expanded ? (
        <div className="fld-hud">
          <button type="button" onClick={() => setResetKey((value) => value + 1)}>
            Fit
          </button>
          <span className="fld-hud-hint">
            {selectedId && !onMap.has(selectedId)
              ? 'Not on the map until you approve it'
              : selectedId && !detailAssetId
              ? 'T to tag · Drag to orbit · Right-drag to pan · Double-click to focus'
              : 'Drag to orbit · Right-drag to pan · Scroll to zoom · Click a node'}
          </span>
        </div>
      ) : null}

      {serviceDown ? (
        <div className="fv-notice" role="alert" title={sidecar.error ?? undefined}>
          <span>Fovica’s local service stopped. New changes can’t be saved.</span>
          {isTauri() ? (
            <button type="button" className="fv-toast-action" onClick={() => void restartSidecar()}>
              Restart
            </button>
          ) : null}
        </div>
      ) : null}

      {deleting ? (
        <ConfirmDelete
          what={
            deleting.length === 1
              ? `“${allAssets.find((asset) => asset.id === deleting[0])?.label ?? 'this reference'}”`
              : `${deleting.length} references`
          }
          many={deleting.length > 1}
          onConfirm={() => removeAssets(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}

      <UpdateToast />

      {toast ? (
        <div className="fv-toast" role="status" aria-live="polite">
          <span>{toast}</span>
          {toastUndo && lastChange ? (
            <button type="button" className="fv-toast-action" onClick={undo} title="Ctrl+Z">
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export default function App() {
  return <Shell />
}
