# Component: EdgeRenderer

**File:** `app/src/map/EdgeRenderer.ts` (canvas draw module, not a React component)
**Type:** Pure function called by MapCanvas render pass.

---

## Signature

```ts
function drawEdges(
  ctx: CanvasRenderingContext2D,
  edges: Edge[],
  zoom: number,
  positions: Map<string, {x:number;y:number}>,
  selectedId: string | null,
  highContrast: boolean,
  darkMode: boolean
): void;
```

## Visual Spec

- **Likeness edges (solid):** 1.5px, color `--ink-3` at opacity = `a` (strength).
  - Selected node's edges: opacity boosted to min(a, 0.8), color `--accent`.
- **Shared-trait edges (dashed):** 1px, 4px dash / 3px gap, color = facet hue
  at 40% opacity, opacity = `a`.
- **Bundling:** only at zoom <0.4; use simple angle-based bundling.
- **Max edges:** 400. If more, raise threshold until ≤400.
- **Threshold by zoom:**
  - zoom <0.4: `a ≥ 0.7`
  - 0.4–1.2: `a ≥ 0.55`
  - >1.2: `a ≥ 0.55` (all qualifying)

## Anti-Patterns

- NO edge labels on canvas (hover tooltip only).
- NO edges drawn for nodes outside viewport (cull).
- NO anti-aliased 0.5px lines (min 1px).

## Pre-Flight

- [ ] Edges cull off-screen.
- [ ] Selected node's edges highlight.
- [ ] Dash pattern correct.
- [ ] Max 400 edges enforced.