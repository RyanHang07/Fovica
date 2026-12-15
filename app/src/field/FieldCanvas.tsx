import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Asset, Edge, LayoutRow } from '../types'
import { FieldScene } from './scene'

/** `?audit=1` exposes the scene in a production build for the audit harness. */
function hasAuditFlag(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('audit')
}

export interface FieldCanvasProps {
  assets: Asset[]
  layout: LayoutRow[]
  edges: Edge[]
  litIds: Set<string>
  selectedId: string | null
  hoveredId: string | null
  reducedMotion: boolean
  darkMode: boolean
  edgeBrightness: number
  onSelect: (assetId: string | null) => void
  onHover: (assetId: string | null) => void
  /** Bump to fly back to the fitted view. */
  resetKey: number
  /** Corner preview while a page has taken over the screen. */
  compact: boolean
  /** Width of the library window on the right, so the cloud centres beside it. */
  insetRight: number
  /** Region that owns an active query's winning cluster; null when idle. */
  queryRegion?: string | null
}

export function FieldCanvas({
  assets,
  layout,
  edges,
  litIds,
  selectedId,
  hoveredId,
  reducedMotion,
  darkMode,
  edgeBrightness,
  onSelect,
  onHover,
  resetKey,
  compact,
  insetRight,
  queryRegion = null,
}: FieldCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<FieldScene | null>(null)
  const [ready, setReady] = useState(false)
  const [edgeHint, setEdgeHint] = useState<string | null>(null)
  const selectRef = useRef(onSelect)
  const hoverRef = useRef(onHover)
  selectRef.current = onSelect
  hoverRef.current = onHover

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    const scene = new FieldScene(
      host,
      { reducedMotion: false, darkMode: true, edgeBrightness: 1 },
      {
        onSelect: (id) => selectRef.current(id),
        onHover: (id) => hoverRef.current(id),
        onEdgeHover: (explanation) =>
          setEdgeHint(explanation ? `${explanation.title}. ${explanation.detail}` : null),
      },
    )
    sceneRef.current = scene
    // Dev uses the handle for debugging. The audit harness also needs it from a
    // production build, so `?audit=1` opts in explicitly; a normal package has
    // neither the flag nor the global.
    if (import.meta.env.DEV || hasAuditFlag()) {
      ;(window as unknown as { __fieldScene?: FieldScene }).__fieldScene = scene
    }
    void scene.init().then(() => {
      if (cancelled) return
      setReady(true)
    })
    return () => {
      cancelled = true
      sceneRef.current = null
      if (import.meta.env.DEV || hasAuditFlag()) {
        delete (window as unknown as { __fieldScene?: FieldScene }).__fieldScene
      }
      scene.destroy()
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setData({ assets, layout, edges })
  }, [ready, assets, layout, edges])

  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setHighlight(litIds, selectedId, hoveredId, queryRegion)
  }, [ready, litIds, selectedId, hoveredId, queryRegion])

  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setTheme(darkMode)
  }, [ready, darkMode])

  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setReducedMotion(reducedMotion)
  }, [ready, reducedMotion])

  useEffect(() => {
    if (!ready) return
    sceneRef.current?.setEdgeBrightness(edgeBrightness)
  }, [ready, edgeBrightness])

  // Layout effect: the scene must know it is compact before the host's resize
  // is observed, or it reallocates the canvas for the corner preview.
  useLayoutEffect(() => {
    if (!ready) return
    const scene = sceneRef.current
    if (!scene) return
    scene.setCompact(compact)
    scene.setInsets(
      compact ? { right: 0, top: 8, bottom: 8 } : { right: insetRight, top: 118, bottom: 48 },
    )
  }, [ready, compact, insetRight])

  useEffect(() => {
    if (!ready || resetKey === 0) return
    sceneRef.current?.fit(true)
  }, [ready, resetKey])

  return (
    <>
      <div ref={hostRef} className="fld-canvas-host" aria-hidden="true" />
      <p className="fv-sr-only" role="status" aria-live="polite">
        {edgeHint ?? ''}
      </p>
    </>
  )
}
