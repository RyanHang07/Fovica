# 500-node proof, 2026-12-18

Decision 6 commits the field to 500 references. Before the first bulk capture,
this pass built a throwaway 500-node library and re-ran the map, scale and
performance gates against it. **The gate is met.**

The live database and library were not written to. All runs used a throwaway
runtime copy of a synthetic database under git-ignored `audit/.work/`.

## Method

1. **Synthetic library.** `python audit/synthetic.py` copies the 60-asset live
   DB to `audit/.work/synthetic-500.db` and adds 440 clones round-robin from 60
   base assets (four clones per base), each with a jittered int8 CLIP embedding
   and the original region, facts and sources. Thumbnail paths point at the real
   library read-only. Result: 500 assets, 500 embedded, 500 layout rows, 14,773
   facts; layout recomputed in 36.9 ms with regions heroes 160, soft 116,
   didone 69, slab 68, wide 52, books 35.
2. **Runtime.** `python audit/runtime.py --db audit/.work/synthetic-500.db
   --library "%APPDATA%/com.fovica.app/library" --work audit/.work/runtime-500`
   served the 500-node copy on `127.0.0.1:8765`; production bundle on
   `http://localhost:4173`.
3. **Audit specs.** `npm run build`, then Playwright audit specs headed on the
   RTX 2060 SUPER (ANGLE D3D11), viewport 1440×900.

## What changed

### Sidecar layout v3

`sidecar/fovica/layout.py` now builds one dense, compact ball of nodes per
region on a face-centred-cubic lattice:

- deterministic LCG per-region rotation plus 1.5% jitter, keeping nearest pairs
  above the renderer's minimum gap;
- ring order minimising the largest adjacent radius sum; ring radius 0.9× that
  sum; depth ±R/√2 in a view-aligned octahedron;
- normalisation matching the app (`SPREAD = 1.2`, x/y spread 165, depth 0.85 of
  x/y), emitted with transport scaling undone so the packed layout arrives
  already separated.

Old layout rows recompute on startup via `LAYOUT_ALGORITHM = 3`.

### Scene

`app/src/field/scene.ts`:

- **Edge selection:** greedy coverage-maximising selection within the existing
  budgets (library 120, region 24, detail 6), per-region quotas proportional to
  node count, degree caps 3 (library) / 2 (region). Region tier considers only
  nodes in the exposed map and refreshes on camera settle via
  `regionVisibilityKey`.
- **Labels:** stacked label/subtitle with a 3px gap (never overlapping), placed
  among right/left/above/below/diagonal candidates at factors
  `[1, 1.35, 1.75, 2.25, 2.85]`, kept inside the exposed map and scored by node
  dot hits first, then hit-disc hits (`rectHitsCircle`).
- **View-plane guard tuning:** `VIEW_GAP = 12`, `VIEW_PASSES = 280`,
  `VIEW_PUSH_EPSILON = 0.1`, `RELAX_PASSES = 160`.

### Audit harness

- New `app/audit/scale.spec.ts` gate covers packing, 3D separation, edge budget
  and coverage, label collisions, orbit coherence, thumbnail tiers, detail and
  query at 500 nodes. It waits for all on-screen region-tier previews and clears
  the dense-label highlight via the scene handle.
- `app/audit/memory.spec.ts` now compares warmed `thumbReady` against lap 5
  rather than the baseline fit reading (0), fixing the pre-existing harness
  assumption documented in `docs/audit/2026-12-15-revalidation/README.md`.

## Results

| Gate | Artifact | Result |
|---|---|---|
| Scale 500 | `audit/artifacts/2026-12-18_01-26-13/scale-500.json` | **Pass** |
| Perf baseline | `audit/artifacts/2026-12-18_01-25-59/run.json` | **Pass** |
| Camera | `audit/artifacts/2026-12-18_01-26-37` | **Pass** |
| Clarity | `audit/artifacts/2026-12-18_01-26-52` | **Pass** |
| Interaction | `audit/artifacts/2026-12-18_01-27-09` | **Pass** |
| Matrix | `audit/artifacts/2026-12-18_01-27-29` | Completed, 0 errors (7 recorded layout findings, see below) |
| Startup | `audit/artifacts/2026-12-18_01-32-03` | **Pass** |
| Read surfaces | `audit/artifacts/2026-12-18_01-31-44` | **Pass** |
| Memory P6 | `audit/artifacts/2026-12-18_01-32-51/memory-p6.json` | **Pass** |

Sidecar tests: `python -m pytest sidecar/tests -q` → **109 pass**. App build
passes.

### Scale 500

Screenshots in `audit/artifacts/2026-12-18_01-26-13/screenshots/scale/`:
`home.png`, `label-dense.png`, `region-tier.png`, `detail-tier.png`,
`query-didone.png`.

| Metric | Value |
|---|---:|
| Startup nodes | 500 at 882.1 ms |
| Placed nodes / distinct screen marks | 500 / 500 |
| Nearest pair at fit | 12.9 px |
| Pairs < 8 px / < 10 px | 0 / 0 |
| Nearest-pair purity / centroid accuracy | 0.986 / 0.992 |
| Exposed-map occupancy | 0.51 |
| 3D min gap / pairs < 30 units | 31.18 / 0 |
| Edges visible / budget | 120 / 120 |
| Nodes touched / coverage per edge | 240 / 2.0 |
| Max edge degree / same-region share | 1 / 1.0 |
| Regions touched | all 6 (books, didone, heroes, slab, soft, wide) |

**Orbits** (3D separation holds in every view):

| View | Pairs < 8 px | Pairs < 10 px | Distinct marks | Purity | Centroid | Pairs 3D < 30 |
|---|---:|---:|---:|---:|---:|---:|
| back | 101 | 144 | 413 | 0.850 | 0.868 | 0 |
| side | 56 | 97 | 453 | 0.822 | 0.830 | 0 |
| top | 76 | 120 | 432 | 0.838 | 0.902 | 0 |

**Dense focus label:** `Lens 6` / `Website heroes` boxes disjoint and inside
the exposed map, 0 node dots under either box, 1 hit disc under the stack.

**Tiers:** region tier at 1.7× fit, 470/470 on-screen previews ready, 24 edges;
detail tier 6 edges; query lights 69 nodes; 0 console/page/network/HTTP errors.

### Perf baseline at 500

Startup: FCP 892 ms, nodes at 952.8 ms, assets response 459.7 ms, 120 edges
drawn, 0 errors.

| Scenario | Frames | p95 | p99 | Longest | Frames > 50 ms |
|---|---:|---:|---:|---:|---:|
| Idle | 702 | 4.3 | 4.3 | 83.4 | 1 |
| Orbit | 140 | 8.3 | 8.4 | 8.4 | 0 |
| Zoom | 253 | 8.4 | 12.5 | 16.6 | 0 |
| Hover | 254 | 8.4 | 25.0 | 108.3 | 2 |
| Select | 53 | 8.4 | 41.7 | 45.9 | 0 |
| Query | 413 | 8.4 | 12.6 | 33.5 | 0 |

Screenshots in `audit/artifacts/2026-12-18_01-25-59/screenshots/baseline/`.

### Memory at 500

Warm readings (lap 5 → lap 10): heap 19.83 → 19.95 MB (+0.6%), 500 thumbnails
ready, 509 textures, 120 edge objects, DOM 2,073 nodes stable. Idle after 45 s:
heap 19.15 MB, p95 4.3 ms. Compared with the lap-5 warm reading: heap growth
-3.4%, DOM drift 0, texture drift 0. `failures: []`, `errors: []`.

### Startup at 500

Cold: FCP 180 ms, canvas 269.7 ms, 500 nodes at 809.2 ms; warm: FCP 124 ms,
500 nodes at 709.0 ms. Long tasks 58–110 ms in the first second, 0 errors.
Earlier baseline run reported FCP 892 ms under a different cold/warm cache
state; both are comfortably inside the audit budget.

## Known residuals

- **Orbit projection collisions are inherent.** Three-dimensional separation is
  invariant (min gap 31.18, 0 pairs under 30), and group coherence passes, but
  flattened views collapse 56–101 pairs under 8 px over 124,750 pairs. The gate
  allows up to 120.
- **Matrix findings are unchanged.** The P5 matrix is a discovery harness and
  still records seven layout findings: Settings controls under the corner
  preview at max scroll on 900×700 (3), 1024×768 (2), 1280×720 (2) and
  1366×600 (4); and the answer sheet running 63 px past its dock at 1366×600 in
  dark, light and high-contrast modes. 0 console/page/HTTP errors.
- **R1 remains open.** Rare long frames are still render-only: the baseline at
  500 saw hover longest 108.3 ms (2 frames > 50 ms), idle 83.4 ms, select
  45.9 ms, query 33.5 ms, while p95 stayed ≤ 8.4 ms. Next step is GPU-side
  attribution.
- **Memory harness fix.** `memory.spec.ts` previously compared lap-10
  `thumbReady` against the baseline fit reading, which is legitimately 0 because
  previews load on demand. It now compares against lap 5, the warmed reading.

## Still blocked before bulk capture

- No gallery collector has a recorded terms review: every entry in
  `sourcing/allowlist.json` remains `enabled: false` with `terms_checked_at:
  null`.
- N8's timed human pass needs a person.
- Sidecar is not bundled/frozen; `fovica-mcp` is not on PATH in packaged builds.
- The live six-image OpenCode enrichment spike is still unrun.
