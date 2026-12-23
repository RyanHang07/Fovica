import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { FACET_DEFS, valueLabel } from './data/mock'
import { useMapState } from './state/MapState'
import { ReviewQueue } from './review/ReviewQueue'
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
  type LibrarySort,
  type LibraryStatus,
  type NavPage,
} from './field/Pages'
import { assetKind, countKinds, shuffleRank, type KindFilter } from './field/kind'
import { buildSearchIndex, searchAssets } from './field/search'
import { fetchSimilar, writeBackup, type IngestResponse } from './data/client'
import { useAssetAnalysis } from './data/hooks'
import { isTauri } from './lib/platform'
import { restartSidecar, useSidecarInfo } from './lib/sidecar'
import { loadClusterNames } from './lib/clusterNames'
import type { FacetName } from './types'
import './field/field.css'

function describeImport(result: IngestResponse): string {
  const parts: string[] = []
  if (result.assets.length) parts.push(`${result.assets.length} imported`)
  if (result.duplicates.length) parts.push(`${result.duplicates.length} already here`)
  if (result.failed.length) parts.push(`${result.failed.length} failed`)
  return parts.join(' · ') || 'Nothing to import'
}

/** Controls a press during a page transition is handed to once it ends. */
const TRANSITION_CLICK_TARGETS =
  'button, a[href], summary, label, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"]'

/** Pages where typing filters in place instead of returning to Search. */
const SEARCHABLE_PAGES = new Set<NavPage>(['search', 'library', 'clusters'])

function Shell() {
  const {
    allAssets,
    layout,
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
    acceptReview,
    rejectReview,
    acceptAll,
    rejectAll,
    retryReview,
    reviewVerdict,
    tagEdits,
    editTags,
    editTagsMany,
    lastTagChange,
    undoTagChange,
    retryCapture,
    importPaths,
    captureUrl,
  } = useMapState()

  const [draft, setDraft] = useState(query)
  const [toast, setToast] = useState<string | null>(null)
  // A toast that reports a tag change offers Undo, and stays long enough to use it.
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
  const [librarySort, setLibrarySort] = useState<LibrarySort>('relevant')
  const [panelInset, setPanelInset] = useState(0)
  const [answerOpen, setAnswerOpen] = useState(true)
  const panelSlotRef = useRef<HTMLDivElement>(null)
  // Read by handlers that run outside React's render (Escape, search typing).
  const navPageRef = useRef(navPage)
  const transitionRef = useRef<ViewTransition | null>(null)
  useLayoutEffect(() => {
    navPageRef.current = navPage
  }, [navPage])

  const expanded = isExpandedPage(navPage)
  const sidecar = useSidecarInfo()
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
    void undoTagChange().then(({ problem, label }) => {
      if (problem) say(problem)
      else if (label) say(`Undone: ${label.charAt(0).toLowerCase()}${label.slice(1)}`)
    })
  }, [undoTagChange, say])

  // Ctrl+Z (Cmd+Z) undoes the last tag change, unless a text box has its own
  // text to undo.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      if (!lastTagChange) return
      const target = event.target as HTMLElement | null
      const field = target?.closest('input, textarea, select, [contenteditable="true"]')
      if (field && !(field instanceof HTMLInputElement && field.role === 'combobox' && !field.value)) return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lastTagChange, undo])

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
   * takeover page, the DOM swap runs inside a view transition so the browser
   * morphs the window across the screen and the map into its corner. Content
   * renders once in its final layout; nothing reflows per frame.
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
      const transition = document.startViewTransition(() => flushSync(apply))
      transitionRef.current = transition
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

  // The nav badge counts everything still actionable: open claims plus jobs
  // that ran out of retries. Not-merged rows are informational, so they are
  // excluded.
  const pendingReview = reviewItems.filter(
    (item) => item.state === 'pending' || item.category === 'failed',
  ).length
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

  const kindCounts = useMemo(() => countKinds(allAssets), [allAssets])

  // Local search across names, summaries, regions and facet values: the query
  // is the intersection of the per-word inverted index, so matches surface in
  // the panel and the field at once.
  const searchIndex = useMemo(() => buildSearchIndex(allAssets), [allAssets])
  const matches = useMemo(() => {
    const text = askedQuery.trim()
    const found = text ? searchAssets(searchIndex, text) : allAssets
    return found.filter((asset) => kind === 'all' || assetKind(asset) === kind)
  }, [allAssets, searchIndex, kind, askedQuery])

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

  const litIds = useMemo(() => new Set(result?.memberIds ?? []), [result])

  // The open reference steps through the list it was opened from, so tagging
  // a batch never means going back to the grid between items.
  const stepIds = useMemo(() => {
    if (navPage === 'approve') return [...new Set(reviewItems.map((item) => item.assetId))]
    if (navPage === 'library') return libraryAssets.map((asset) => asset.id)
    return panelAssets.map((asset) => asset.id)
  }, [navPage, reviewItems, libraryAssets, panelAssets])
  const stepIndex = detailAssetId ? stepIds.indexOf(detailAssetId) : -1
  const stepTo = (offset: number) => {
    const id = stepIds[stepIndex + offset]
    if (!id) return
    setDetailAssetId(id)
    selectNode(id)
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
        assets={allAssets}
        onOpen={selectItem}
        onRefine={refineAnswer}
        onRename={renameRegion}
        onHide={() => setAnswerOpen(false)}
      />
    ) : null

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
  ) : undefined

  const page =
    navPage === 'library' ? (
      firstRunPage ?? (
        <LibraryPage
          assets={libraryAssets}
          total={allAssets.length}
          kind={kind}
          counts={kindCounts}
          onKind={setKind}
          status={libraryStatus}
          statusCounts={statusCounts}
          onStatus={setLibraryStatus}
          sort={librarySort}
          onSort={setLibrarySort}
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
      firstRunPage ?? (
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
      <ReviewQueue
        items={reviewItems}
        onAccept={(item) => void acceptReview(item).then((problem) => problem && setToast(problem))}
        onReject={(item) => void rejectReview(item).then((problem) => problem && setToast(problem))}
        onAcceptAll={(items) => void acceptAll(items).then((problem) => problem && setToast(problem))}
        onRejectAll={(items) => void rejectAll(items).then((problem) => problem && setToast(problem))}
        onEdit={(item, nextValue) => {
          if (!item.facet) return
          void editTags(item.assetId, item.facet, {
            remove: item.value || undefined,
            add: nextValue || undefined,
          }).then((problem) =>
            say(problem ?? (nextValue ? `${item.label} updated` : `${item.valueLabel} removed`), !problem),
          )
        }}
        onRetry={retryReview}
        onRetryAll={(items) => items.forEach(retryReview)}
        onOpen={(assetId) => setDetailAssetId(assetId)}
      />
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
      className={`fv-app fv-app--field${expanded ? ' is-expanded' : ''}${expanded && detailAsset ? ' is-reading' : ''}${libraryEmpty ? ' is-empty' : ''}`}
    >
      <a className="fv-skip-link" href="#fovica-main">
        Skip to the field
      </a>

      <main className="fld-main" id="fovica-main">
        <FieldCanvas
          assets={allAssets}
          layout={layout}
          edges={edges}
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
          queryRegion={result?.winnerRegion ?? null}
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
              total={allAssets.length}
              groups={regions.length}
              result={result}
              menuOpen={menuOpen}
              onMenuOpen={setMenuOpen}
              navPage={navPage}
              onNavPage={goToPage}
              inboxCount={inboxCount}
              reviewCount={pendingReview}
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
                onReanalyze={() => setToast('Queued for the next agent batch')}
                onAcceptConcept={(assetId, facet, value) => {
                  void reviewVerdict({ assetId, facet, value, verdict: 'accepted' }).then((problem) =>
                    setToast(problem ?? 'Concept accepted'),
                  )
                }}
                onRejectConcept={(assetId, facet, value) => {
                  void reviewVerdict({ assetId, facet, value, verdict: 'rejected' }).then((problem) =>
                    setToast(problem ?? 'Concept rejected. It will not return.'),
                  )
                }}
                onEditConcept={(assetId, facet, fromValue, toValue) => {
                  void editTags(assetId, facet, { remove: fromValue, add: toValue }).then((problem) =>
                    say(problem ?? 'Concept updated', !problem),
                  )
                }}
                onEditTags={editTags}
                onPrev={stepIndex > 0 ? () => stepTo(-1) : undefined}
                onNext={stepIndex >= 0 && stepIndex < stepIds.length - 1 ? () => stepTo(1) : undefined}
                position={stepIndex >= 0 ? `${stepIndex + 1} of ${stepIds.length}` : undefined}
                focusTagsKey={focusTagsKey}
                onUndoTags={() => undoTagChange().then(({ problem }) => problem)}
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
          total={allAssets.length}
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
            {selectedId && !detailAssetId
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

      {toast ? (
        <div className="fv-toast" role="status" aria-live="polite">
          <span>{toast}</span>
          {toastUndo && lastTagChange ? (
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
