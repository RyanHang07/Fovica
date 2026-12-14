# Field rebuild — status and reference audit

Updated 2026-11-20. Scope: the full-bleed map screen only. Reference: PebbleScope
screenshot supplied in chat (dense glowing network, dark floating panels, one
strong highlighted subgraph).

**2026-12-09 update:** this file is the field rebuild record, not the product
status. The navbar now has Library and Clusters as well as Upload/Approve/Audit;
the field has real depth; and Playwright is at 51/52 with one `didone` count
mismatch. See [current-state.md](current-state.md) for the verified state and
the N1–N10 slice plan.

## Direction (locked)

- Full-bleed PixiJS 3D field. No top bar, no group list, no fixed inspector.
- One right-hand library window only: brand/status/menu, navbar
  (Search/Library/Clusters/Upload/Approve/Audit), persistent search, page body.
  No floating left controller and no second detail overlay.
- Library window holds the four ingest-type filters and the search word, and a
  randomized mosaic of the whole library. It never becomes the answer set.
  Clicking a reference replaces the window body with its detail; the navbar,
  search and field map stay visible.
- Black-and-white base, minimal text, motion-first, one bluish-purple signal.
- Never an empty answer: closest result always named, thin evidence labelled.
- Inbox / Review / Settings / Detail stay reachable, but are not being redesigned.

## Design follow-ups (from market research + user)

- [x] **Detail opens in the one right-hand window.** Clicking a node or tile
      replaces the window body with `AssetDetail` (`.fld-panel-detail`); the
      navbar, search and field stay visible. No separate `.fld-detail` overlay
      and no floating left controller (`app/src/App.tsx`,
      `app/src/field/FieldPanel.tsx`, `app/src/asset/AssetDetail.css`).
- [x] **Hover shows the neighborhood.** Hovering a node glows its edges and
      grows it; edges elsewhere stay quiet.
- [x] **Search integrated into the window.** One persistent search field under
      the navbar; it is visible on every page and on the open detail. Typing
      from detail returns to the filtered mosaic. The old duplicate detail
      search box was removed.
- [x] **Navbar + pages replacing the window body.** Tabs Search (default),
      Upload, Approve, Audit (`app/src/field/Pages.tsx`,
      `app/src/field/FieldPanel.tsx`, `app/src/field/field.css`). Panel is wider
      (`clamp(560px, 42vw, 720px)`; `scene.ts` `measureInsets` mirrors it).
- [x] **Faster local search.** `app/src/field/search.ts` — inverted index over
      label/summary/region/kind/facets parsed once; query = simultaneous
      intersection of the per-word sets; weight by field importance. Used by
      `panelAssets`, so the mosaic changes with the search.
- [x] **Playwright e2e suite** at `app/e2e/field.spec.ts` and
      `app/e2e/viewports.spec.ts` (51/52 in the 2026-12-09 run; one `didone`
      count mismatch). `app/e2e/probe.spec.ts` is a temporary screenshot probe.
- [x] **Market research doc**: `docs/field-design.md`.

## Done

- [x] Pixi scene over sidecar `layout_rows` with perspective camera, depth sort,
      drag orbit, wheel zoom, click select, double-click focus, Fit.
- [x] Star presence: mass tracks connection degree (hubs get bigger); crisp
      dots, no ambient halo. Decorative dust motes were removed — they looked
      like extra, unclickable nodes.
- [x] Neutral edge web: legible at rest, local links stay stronger than long
      cross-group spans, and the link count is capped to the strongest 480.
- [x] Highlighted subgraph: verified live. Lit nodes are white stars with
      purple relations; the matched references light together and read as a
      chain. Sidecar now returns `memberIds` matching `stats.references`.
- [x] Panel header: FOVICA wordmark, status line and the Menu (Inbox / Review /
      Settings / import / theme). No floating left controller. Status leads with
      the winning group name and counts `result.stats.references`.
- [x] Library window: navbar (Search/Library/Clusters/Upload/Approve/Audit
      tabs), one persistent search field, wider 560–720px, Images / Fonts /
      PDFs / Links filters, text matching, stable shuffled whole-library mosaic,
      styled fallback tiles, 2 px selected outline. Opening a reference swaps
      the window body to the compact detail; Escape or Back restores the mosaic.
- [x] Takeover pages: Library, Clusters, Upload, Approve, Audit and Settings
      expand the window and shrink the map to a 280×180 live corner preview.
      The switch runs inside a view transition and respects reduced motion.
- [x] Real depth: sidecar `layout.py` distributes group centres through a
      spherical volume and fills 3D lobes; `scene.ts` maps layout z to 260 world
      units and packs pairs in x/y/z. Depth is no longer decorative.
- [x] Screen space: crisp dot texture; only the selected node carries a halo
      and ring. A deterministic 3D packing pass enforces `MIN_GAP = 40` between
      nodes in `scene.ts` across x, y and z, so screen distance holds even with
      real depth. Measured at 1280×720: nearest dot 14.9px, p10 20.1px, median
      27.5px (previously nearest 2.3px, p10 5.5px).
- [x] Panel/field sync: clicking a tile selects the field node; clicking blank
      clears selection; both refs are verified.
- [x] Empty state: search with no matches shows "Nothing in this type matches
      that word" + Clear search; the status still names a winner with 0 refs.
- [x] Light mode: verified; scene palette switches (LIGHT dot/edge/signal), and
      the light screenshot is captured to `field-light.png`.
- [x] Reduced motion: wired (`settings.reducedMotion` → `scene.setReducedMotion`,
      dataset flag); static verification only.
- [x] Cloud composition: centered at 43% with panel; recenters when the panel is
      hidden. Widths verified: 1283x944, 1440x900, 1728x1117.
- [x] Sidecar query endpoint verified (`winner`, reference counts, grades).
- [x] Dark/light tokens, `--field-shadow`, panel width rules, 4-column mosaic.

## Found during audit (out of scope, noted for later)

- **Detail overlay overflow (fixed).** The full-page detail uses a `3fr / 2fr`
  grid with a 360px metadata minimum. Forcing it into a 360–440px overlay made
  the grid 475px wide inside a 372px box, opening the page 103px horizontally;
  focus on the close button scrolled the whole app left. The unified panel and
  its stacked `.fld-panel-detail` layout remove the overflow. Regression test
  asserts `scrollWidth === clientWidth`.
- SQLite `sqlite3.InterfaceError: bad parameter or other API misuse` on a few
  thumbnail requests when the connection is shared across threads. Looks like a
  concurrency issue, not a map problem.

## Verification

- [x] Playwright `field.spec.ts` + `viewports.spec.ts`: **51/52 green** in 2.5
      min, including the unified panel, takeover pages, nine window shapes,
      detail overflow, and the field legibility check (minimum node distance +
      only-selected glow). One failure: the `didone` status count expects 19 and
      receives 18 (`field.spec.ts:255`).
- [x] `npm run build` passes (rolldown, EXIT=0); `npx tsc -b` passes (EXIT=0).
- [x] `.claude\skills\impeccable\scripts\impeccable.cmd detect --json --changed`
      flags only the pre-existing "side-tab" warning in
      `app/src/settings/Settings.css` (secondary route, not redesigned yet).
      Generated `graphify-out/graph.html` is ignored in `.gitignore`.

## Remaining

The field rebuild is essentially done; product completion is tracked separately.
Use **N1–N10** in [current-state.md](current-state.md). The immediately relevant
field items are in N7 (semantic zoom tiers, edge budgets, explain, exact home
restore) and N10 (thumbnail concurrency, temp probe, scratch scripts).

Optional polish left over from the field pass:

- Revisit `fld-panel` hide breakpoint (1080): maybe an optional compact-panel path.
- Move `AssetDetail.css` / `Settings.css` antipatterns out of scope: convert the
  side-tabs to subtler accents or radii + borders, re-run detect.
- Screenshot sanity with headless at other aspect ratios.

## Reference audit (PebbleScope)

Keep:

- Full-bleed black field, thin neutral web, panels floating over the graph.
- Graph dominant on the left, library window on the right, 20 px gutters.
- Restrained type, small caps labels, dense image mosaic, 2 px accent outline
  on the selected tile.
- Dense cluster mass near the middle with the outer fringe running under panels.

Current diffs (accepted):

- Stars are cream/white on their scale; reference uses white cores with smaller
  warm halos. Acceptable shift to keep the field monochrome.
- Neutral edges are one level lighter than the reference; used for legibility.
- Reference colors the answer chain with orange/blue; Fovica keeps one purple.
