# Changes from the map, tags and speed review (2026-12-15)

This lists what changed across PRs #1 to #5, in merge order. Numbers come from
headless Chromium with software WebGL on the synthetic fixture (120 references,
scaled to 960 where noted). Long tasks, CPU and heap are the reliable measures
there; real frame rates still need a check on the Windows PC
(`docs/try-it-on-your-pc.md`).

## 1. Map: faster and calmer, clearer edges and previews, quick tag editing (#1)

- The map draws only when something changes and comes to rest. Idle drawing at
  120 references went from 84 ms of CPU per 3 s to 0.
- A page switch no longer resizes the renderer. At 960 references the worst
  freeze went from 916 ms to 396 ms, and zooming no longer freezes at all.
- Overview shows dots and edges only; previews load as you zoom in, downscaled,
  and the graphics shader compiles at load. Heap at 960 went from 116 MB to 86 MB.
- A selection's links draw bright and the rest of the web fades. Edges stop at
  node edges.
- Tags sit right under a reference's title. Type a few letters, pick a known
  value with Enter, remove with one click, and step to the next reference with
  Alt+Down, J / K or the header arrows. T on a selected map node opens it ready
  to tag. Free text never saves a new value.
- The Approve list no longer empties after every sidecar write.
- Screenshots and step counts: `docs/audit/2026-12-15-map-and-tags/`.

## 2. Speed: lighter Library switch and map spacing (#2)

- Library tiles skip layout and paint when off screen, and the mosaic renders in
  slices without moving tiles already shown.
- Both spacing passes find nearby nodes through a grid instead of every pair,
  with identical results.
- At 960 references: Library switch worst freeze 341 ms to 203 ms, map ready
  7.8 s to 4.9 s.
- The corner map hides while a reference is open and returns when it closes.

## 3. Tags: batch tagging in the Library, and undo (#3)

- Select (or Ctrl/Cmd-click, Shift-click for a run) picks several references.
  The bar shows their tags with counts and can add a tag to all of them.
- Adding never swaps a value out; references whose facet is full are skipped
  and counted.
- A batch saves as one request and undoes as one change. Undo works from the
  toast, from the reference panel, or with Ctrl+Z / Cmd+Z.
- Screenshots: `docs/audit/2026-12-15-batch-tags/`.

## 4. Map: clusters regroup as whole pieces in stages, gentle edge arcs (#4)

- When a query regroups the map, other clusters step aside as whole pieces or
  stay still. Separate motions dropped from 72 to 90 per query to 4 to 9.
- A move runs in stages: labels and edges dim, clusters move on a symmetric
  ease, then labels, edges and the hull return. When more than four clusters
  would move, the regroup fades in place instead.
- Under reduced motion every regroup is a short fade with a brief glow on the
  matches, and the camera cuts.
- Clusters stay stable: homes, membership and camera are unchanged across
  queries, and every reference returns exactly home after a clear.
- Edges are gentle arcs (8% of length, at most 26 px), and highlighted links sit
  on a thin casing in the background colour. Paint cost is unchanged.
- Numbers and screenshots: `docs/audit/2026-12-15-map-polish/`.

## 5. Repo care (#5)

- CI on GitHub Actions: app build and lint, sidecar tests (CPU torch), and the
  Playwright e2e suite on pull requests.
- Playwright uses Edge locally and bundled Chromium in CI, and starts the dev
  server itself when one isn't running.
- Steadier tests: the edge brightness setting and the Clusters page count no
  longer race. Two sidecar tests that need the gitignored font corpus skip when
  it is absent.
- `npm run perf` measures idle, orbit, zoom, search and a Library switch in
  headed Edge against a 20 ms budget.
- `docs/try-it-on-your-pc.md` covers perf and a throwaway library
  (`FOVICA_DB` / `FOVICA_LIBRARY`) so testing never touches your own data.
- Removed two leftover debug files: `app/debug-home.png` and
  `app/debug-thumb.cjs`.

## Checks at merge

- `npm run build` passes; lint has the same 16 warnings as before.
- Sidecar: 50 passed, 2 skipped (corpus files absent in CI).
- Playwright e2e: 70 of 70.
