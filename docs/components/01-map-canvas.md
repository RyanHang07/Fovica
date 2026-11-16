# Component: MapCanvas

**File:** `app/src/map/MapCanvas.tsx`
**Type:** Client leaf (`'use client'`)
**Renders:** The primary map surface — Canvas 2D, d3-force layout, semantic zoom.

---

## Props API

```ts
interface MapCanvasProps {
  assets: Asset[];                    // corpus subset (filtered)
  layout: LayoutRow[];                // persisted positions (revision-keyed)
  edges: Edge[];                     // likeness + shared-trait edges
  onNodeSelect: (assetId: string) => void;
  onNodeHover: (assetId: string | null) => void;
  selectedId: string | null;
  hoveredId: string | null;
  query: string;                     // drives re-heat
  reducedMotion: boolean;
  highContrast: boolean;
  darkMode: boolean;
}
```

## Visual Spec

- **Canvas:** full viewport of the map region (flex-1, min-h-[100dvh]).
- **Background:** `--bg` with a subtle 24px grid (1px lines at 4% opacity) for
  spatial reference. Grid fades out below zoom 0.6.
- **Nodes:** 3-tier semantic zoom (see design language §4 of
  `fovica-graph-readability-accessibility.md`):
  - `<0.4`: 4px dot, color = dominant facet hue, no label.
  - `0.4–1.2`: 90×160 thumbnail (9:16), 1-line label 11px below.
  - `>1.2`: full card (thumbnail + label 13px + confidence sentence 11px).
- **Edges:** solid (likeness) / dashed (shared traits), opacity = strength `a`.
- **Mini-map:** 120×80, bottom-right, toggleable, hidden <1280px.

## Motion (GSAP + d3-force)

- **Layout engine:** d3-force, not GSAP. GSAP handles UI chrome only.
- **Re-heat on query:** `simulation.alpha(0.3).restart()`; settle when
  `alpha < 0.005` or 1.5s elapsed.
- **Home restore on clear:** tween positions back to persisted `layout` rows
  over 400ms ease-out (GSAP `gsap.to` on a proxy object, applying to canvas).
- **Pan/zoom:** native wheel/pinch/drag with momentum (friction 0.92). Bounds:
  20% overscroll then snap.
- **Reduced motion:** skip simulation animation; instant layout + 200ms
  crossfade.

## Accessibility

- `role="application"`, `aria-label="Design reference map"`.
- Keyboard: arrow keys move focus to nearest node (spatial), Enter opens
  inspector, Escape closes, `/` focuses search.
- Screen reader: each focused node announces
  `"Concept: {label}, {grade}, {n} sources"`.
- Focus ring: 2px solid `--accent` on the canvas node (drawn on canvas, not
  DOM — use a highlight ring in the render pass).
- `prefers-reduced-motion` disables force animation.

## Multi-Agent Notes

- **Agent A (layout):** owns d3-force simulation, position persistence,
  re-heat logic.
- **Agent B (render):** owns Canvas 2D draw pass, semantic zoom tiers, edge
  rendering.
- **Agent C (interaction):** owns pan/zoom, hit-testing, keyboard nav, hover.
- Agents must not duplicate state; share via a single `MapState` context.

## Anti-Patterns

- NO rendering full 1440×2560 images on canvas.
- NO more than 400 edges.
- NO perpetual motion.
- NO `window.addEventListener('scroll')`.

## Pre-Flight

- [ ] Semantic zoom tiers render correctly at all zoom levels.
- [ ] Re-heat settles within 1.5s.
- [ ] Home restore works on query clear.
- [ ] Keyboard nav reaches every node.
- [ ] Reduced motion disables animation.
- [ ] 60fps on 120-asset corpus.