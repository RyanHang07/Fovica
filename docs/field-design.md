# Field map design: market research and recommendations

Updated 2026-11-20 (state corrected 2026-12-09). Product:
`docs/field-rebuild-todo.md` has the build/verification record;
[current-state.md](current-state.md) has the verified app state and the N1–N10
slice plan.
This file records what the market says about node maps, what our design does
about it, and the remaining recommendations.

## Market research (why these patterns)

Tools audited: Graph Explorer, Nomik, Prisme (AI Insights), Semiotic Network
Explorer, Antlect EdgeOps, KubeSkoop, Kubiya, KuebSkoop (vendor docs and public
examples).

Shared vocabulary of node maps like ours:

- **Click a node to see details.** Graph Explorer ("click the node to select it,
  the details panel opens"), Nomik ("click any node to open its details panel"),
  Prisme ("click any node to load its details on the right"), Semiotic,
  Antlect EdgeOps ("clicking a node opens a panel"), Kueb ("click a node to
  highlight its neighborhood"). The pattern is universal: the graph stays
  visible, a panel with details opens next to or above it.
- **Detail panels open on the right.** Prisme, Kubiya, Graph Explorer.
  Antlect EdgeOps puts it in a top corner, but the dominant default is right.
  The search box usually lives in the detail panel too (Antlect, KubeSkoop), so
  searching happens without leaving the graph context.
- **Edge thickness / color conveys relationship weight.** Semiotic ("edge
  thickness maps d.weight"), Antlect ("edges are bundled and colored by the
  legend"), Prisme (uses/delegates/similar edge styles).
- **Cluster meaning is visible.** Antlect ("Spoke nodes can collapse into a
  group"), Antlect ("Edges are bundled"), Prisme ("tightly connected clusters
  pull together"), KuebSkoop ("hover shows details"), Antlect ("click panel
  lists the stored attributes"). Labels always present or on hover; tooltips on
  hover.
- **Search is integrated with the panel and the field.** Antlect, Prisme —
  the mosaic changes with the query; Graph Explorer centers/highlights on
  search.
- **Expand neighbors on demand.** Graph Explorer double-click fetches the
  neighborhood. Kueb: "click a node to highlight its neighborhood" (call it
  "follow the links").
- **Layout keeps the graph clear.** Hierarchical grouping with spokes
  (Antlect), distance-based separation, limit density.

## Gaps in our current field (from the audit)

1. Clusters have no name. Nothing tells you what a cluster *means* — the
   region label only appears on hover over a node.
2. Edges at rest are too faint to read as a relationship web; the relationship
   between edges (strength, direction) is not evident.
3. Clicking a node (or a tile) opens detail, but it covered the field — no
   right-hand UI, no integrated search.

## What we implemented

- **One right-hand window, detail included.** Clicking a node or tile opens the
  asset detail *inside* the library window (`.fld-panel-detail`), replacing the
  page body while the navbar, search field and field map stay visible. There is
  no second floating panel and no left-hand menu. The detail uses a compact
  stacked layout (preview, then record) so it fits `clamp(560px, 42vw, 720px)`
  instead of overflowing the viewport.
- **Navbar + pages replacing the mosaic.** The window has a navbar: tabs
  **Search** (default), **Library**, **Clusters**, **Upload**, **Approve**,
  **Audit**. Search keeps the side window; every other tab takes over the
  screen and leaves a 280×180 live map preview. Upload opens the import page,
  Approve the review queue, Audit a health summary of the field (assets, edges,
  weak links). Settings opens from the header menu.
- **One persistent search field.** Search sits directly under the navbar tabs
  and stays visible on every page and on the open detail. Typing from a detail
  or a secondary page returns the window to the filtered mosaic. The field
  behind still lights the answer set.
- **Wider right UI.** Panel is `clamp(560px, 42vw, 720px)` and the camera's
  right inset matches (`app/src/field/scene.ts` `measureInsets`).
- **Hover shows the neighborhood.** Hovering a node glows all edges incident
  to it in the signal color, the node grows, and its label is always visible.
- **Camera gestures.** Left drag orbits, and orbits the selected reference when
  one is open, so a single asset can be inspected from any side. Middle, right
  or Space + left drag pan the cloud; the wheel zooms toward the pointer, and
  tilt runs to ±72°. `Fit` returns to the fitted overview
  (`docs/camera-flexibility-plan.md`).
- **A readable field.** Unselected references are crisp marks with no halo;
  only the selected node blooms. A deterministic packing pass enforces a
  minimum world gap (`MIN_GAP`, `spreadNodes`) in x, y and z; the sidecar
  distributes group lobes through a spherical volume and layout z maps to 260
  world units, so depth is real rather than decorative. Edges fade with
  distance and more strongly across groups. Decorative dust was removed because
  it read as unclickable nodes.
- **Local search: names + facets, parsed once.** `src/field/search.ts` builds
  an inverted index over label, summary, region, kind and facet values once.
  A query is the *intersection* of the per-word sets — every word must be
  found somewhere in the searchable fields ("simultaneously"). Weighted so
  name hits sort first. This is used for the mosaic (`panelAssets`), so
  searching changes the panel contents while the field keeps the answer set.

## Recommendations (not yet done)

1. **Name the clusters in the field.** Options:
   - Render a small chip at the cluster centroid ("Didone editorial · 19 refs")
     using the sidecar's `winnerRegion`/`winner`. It needs `layout` rows to
     know group centers — the layout already carries `regionName` per row and a
     real `z`, so a mean 3D position per region is cheap.
   - On hover over a node, show a tooltip: asset label + region name +
     connection count. It tells you the cluster's meaning and "this is
     N references" at a glance.
2. **Double-click to open the detail** (markets: "double-click node expands
   neighborhood"). Currently double-click focuses the node (camera). Add
   `setDetailAssetId(hoveredId)` on a second dblclick without selection, or
   make double-click always open the detail instead of zooming.
3. **Edge semantics upgrade (optional).** Keep thickness = strength (done) and
   add color for the answer group ("lit" edges already purple). Consider fading
   all non-answer edges at 50% alpha by default (we do this when a search
   result is active) so the answer reads first.
4. **"Find similar" affordance.** The market has it as a button on the node.
   We have it as "Find similar" in the AssetDetail — surface it in the node
   hover tooltip, and use the sidecar's `fetchSimilar` when available.
5. **Mini-map.** Antlect/Kueb include a small overview map in the corner;
   cheap to add to the HUD with the current camera state for future work.
6. **Hover a tile → select its node in the field.** When a search is active,
   clicking a detail tile should also `selectNode` — done (`selectItem`).
