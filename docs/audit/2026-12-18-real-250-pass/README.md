# Real-250 pass — findings and measurement report

**Date:** 2026-12-18
**Status:** S0–S2 complete. Measurement only: no app or database fixes were
applied and nothing was committed. S3 waits on approval of the ranked findings
below.

**Verdict:** the real 250-asset library exposes failures the 120-asset corpus
and synthetic 500-node proof could not see. The canonical eval gate **fails** on
the real library (mean rank 54.45, state 5/12), the scale gate **fails** at 250
(168 distinct marks vs 250 expected), 190 captured sites sit unclassified in
one `Library` lobe, first query on a fresh sidecar blocks for 14.5–16.6 s, and
captured-site detail hides rights/terms/capture provenance. Startup, clarity,
read surfaces, memory and camera pass; matrix's seven failures are stale
harness assertions, not app defects.

Plan: `docs/audit/2026-12-18-real-250-pass/plan.md`.

## 1. Environment and method

| Item | Value |
|---|---|
| Target | Production build on `http://localhost:4173` (`npx vite preview --port 4173 --strictPort`) |
| Sidecar | `python audit/runtime.py` on `127.0.0.1:8765`, token `dev`; DB copy `audit/.work/fovica.db`; library opened read-only |
| Browser | Headed Microsoft Edge 159 at 1440×900 |
| GPU | ANGLE Direct3D11, `NVIDIA GeForce RTX 2060 SUPER (0x00001F06)`; WebGL2 |
| Data | 250 assets / 250 embedded / 251 source rows / 191 harvest rows; live DB and library untouched |
| Run ID | `2026-12-18_real250` |
| Artifacts | `audit/artifacts/2026-12-18_real250/` |

S0 backup: `sourcing/backups/20261218-025911/` — integrity `ok`, 250 assets,
250 embedded, 251 sources, 694 library files, 242,709,234 bytes. Saved
`fovica.db`, `meta.json`, `library-index.json`.

S0 checks: sidecar suite **121 passed**; `npx tsc -b` pass; `npm run build`
pass; `npm run lint` pass with warnings only. Runtime ready in 1.36–1.61 s on
the audit copy (health 250 assets, no fixture banner).

The S1 UI walkthrough (`audit/real250_ui.mjs`) and R1 GPU trace
(`audit/real250_gpu.mjs`) used the same headed RTX 2060 SUPER environment. No
console, page, HTTP or request errors were recorded in any S1/S2 run; the
matrix, memory and scale runs also recorded `errors: []`.

## 2. Ranked findings

### P0 — R250-01 Real library is mostly unclassified and fails its eval gate

**Observed.** 190 of 250 assets (`website_screenshot`, 76%) have empty facets
and all sit in one region `Library`. The other 60 curated assets carry every
facet and populate six regions (`Website heroes` 20, `Soft digital` 14,
`Didone editorial` 8, `Slab & packaging` 8, `Wide grotesque` 6,
`Quiet books` 4). Only 40/40 fonts and 20/20 web rows have non-empty facets;
0/190 captures do.

**Eval.** `evals/report.md` (real-250 copy) **FAILS**:

| Metric | Real 250 | Required |
|---|---:|---|
| mean `first_good_rank` | **54.45** (n=11) | gate fail |
| `state_correct` | **5/12** | gate fail |
| `field_stable` | 12/12 | yes |
| `dead_end` | 0 | yes |
| client parity | 12/12 | yes |
| layout unchanged | yes | yes |

Queries `dithering`, `red`, `halftone`, `editorial spreads` and `editorial`
return `nothing` where the labels expect thin/emerging/strong; `didone` returns
`thin` where strong expected; `didone editorial` returns `thin-conjunction`
where strong expected. The UI walkthrough shows the real user-facing shape:
`portfolio` → 1 thin reference, `dark` → 1, `3d` → 2, `minimal`/`dithering`/`red`/
`halftone`/`editorial` → nothing exact with 3 nearest, `sans` → 12 thin from
`Soft digital`, `didone` → 8 thin, `website` → 20 thin from `Website heroes`.
The answers are honest about being thin/nothing, but the captured library cannot
answer design queries because it was never classified.

**Impact.** Core search/map grouping is useful only for the 60 curated rows.
`Clusters` is dominated by one `Library` card (190 tiles), the map is one
190-node lobe plus six small lobes, and 202 live queued enrichment jobs / 0
hypotheses (250 queued in the audit copy after startup auto-seed) remain the
only intended path to classification.

**Evidence.** `audit/artifacts/2026-12-18_real250/real-250/inventory.json`,
`real-250/ui-walkthrough.json`, `evals/report.md`.

**Decision required (plan §6):** choose **(a)** derive deterministic
facets/regions from measured facts (palette/hue, H1 typography, dimensions,
etc., with provenance) so map/search work now, or **(b)** keep classification
enrichment-only and make the "not analyzed yet" state explicit in Search,
Library and Clusters while the enrichment backlog waits. Either way, this is
the first fix slice because it controls the map, query and Clusters work.

### P1 — R250-02 Stale `region_defs` contradicts the 250-asset field

`region_defs` still sums to **60** curated assets (including four zero-count
legacy regions `Rust field`, `Photocopy grain`, `Halftone press`,
`Dither & early screen`) and has no `Library` entry, while the field renders 250
nodes and Clusters derives seven groups of 250 from assets. `/query` reads
`region_defs` (sidecar `api/cluster.py`, `db/repo.py`). This is the
map/query/Clusters consistency defect behind the region labels and counts.

**Evidence:** `real-250/inventory.json` (`region_defs`, `regions`,
`facet_coverage`); code paths in `sidecar/fovica/layout.py`,
`taxonomy.py`, `api/cluster.py`, `db/repo.py`.

**Fix direction:** make `region_defs` (or the query path's region source) derive
from the live asset regions; remove or explain zero-count legacy rows. Pair with
R250-01 so map, Clusters and query agree.

### P1 — R250-03 Scale gate fails on the real 250-node library

`scale.spec.ts` parameterized for real 250 runs and **fails**: expected 250
distinct marks, received **168**. Details from `scale-250.json`:

| Measure | Home | Back orbit | Side orbit | Top orbit |
|---|---:|---:|---:|---:|
| placed | 250 | 250 | 250 | 250 |
| distinct marks | **168** | 191 | 201 | 204 |
| nearest pair (px) | **6.66** | **1.68** | **0.40** | **0.65** |
| pairs < 8 px | **124** | **79** | **52** | **53** |
| pairs < 10 px | **180** | 150 | 84 | 104 |
| 3D min gap | 39.3 | 39.3 | 39.3 | 39.3 |
| pairs 3D < 30 | 0 | 0 | 0 | 0 |
| nearest purity | 0.952 | 0.956 | 0.912 | 0.884 |
| centroid accuracy | 0.800 | 0.736 | 0.516 | 0.756 |

Home occupancy is 0.27; the 190-node `Library` lobe has centre `(400.2, 520.5)`
and spread 93.9 within an exposed map of 815×734. Edges pass their budget:
120 visible, all 7 regions touched, 206 nodes touched, coverage 1.72, max degree
3, same-region share 0.967. Dense label is inside the map with no node/hit-disc
hits; region tier has 244/244 on-screen previews ready; startup FCP 860 ms,
250 nodes 925.1 ms; 0 errors. `query didone` lights 8, with the query map label
recorded hidden (`alpha: 0`) at fit.

**Impact.** On the actual library, at the default fit many references overlap
into 168 visible marks; the existing synthetic-500 proof (12.9 px nearest, zero
pairs <8) did not predict this because its clones retained curated regions.
3D separation still holds (39.3 min gap, no 3D pairs under 30), so orbit
projection collisions remain inherent, but the home-view packing failure is
real.

**Evidence:** `audit/artifacts/2026-12-18_real250/scale-250.json`;
uncommitted parameterization in `app/audit/scale.spec.ts`.

**Fix direction:** split or size the 190-node lobe / improve projection packing
for large regions, then re-run both real-250 and synthetic-500 scale gates.
Do not weaken the distinct-marks or pair-distance assertions.

### P1 — R250-04 First embedding query blocks 14.5–16.6 seconds

On a fresh sidecar, ready and serving `/health`, the first embedding-backed
`/api/v1/query` took **14,521.5 ms**. In the UI walkthrough the first query
(`portfolio`) took **16,648 ms**; subsequent queries took 374–482 ms. Warm query
timings: sidecar embedding p50 40.1 ms / p95 45.6 ms; lexical p50 12.1 ms /
p95 38.9 ms. Sidecar startup itself is fast now (1.36–1.61 s ready), so the
former A-004 startup cost has moved into the first query path rather than being
removed end to end.

**Impact.** A user typing the first query after opening the app waits ~16 s
with no useful result. This is the largest single user-facing latency in the
pass.

**Evidence:** `real-250/sidecar.json` (`query_embeddings.first_call_ms`);
`real-250/ui-walkthrough.json` (`queries.portfolio.queryResponseMs`);
`startup-p1.json`.

**Fix direction:** preload/warm the embedding stack off the interaction path or
keep it resident across queries, and make the first-query wait visible; confirm
the cold query drops near warm cost without re-introducing eager sidecar
import cost.

### P1 — R250-05 Clusters click runs the query but leaves Clusters and shows stale status

Clicking the first cluster (`Library`) from a clean state sends
`POST /api/v1/query` with `{"query":"Library"}` and sets the search field to
`Library`, but the UI stays on the Clusters page (`activeTab: Clusters`, no
search page, `ans-card` count 0, detail count 0) and the status changes to
`Didone editorial 3 nearest nothing exact` with 3 nodes lit. The page does not
navigate to the results, does not show the answer, and the status no longer
matches the Clusters content. This contradicts the current-state claim that
clicking a cluster lights the group.

**Evidence.** `real-250/ui-walkthrough.json` (`clusters` block) and
`screenshots/ui-walkthrough/clusters-after-click.png`;
`app/src/field/Pages.tsx`, `app/src/App.tsx` (`onAsk={(name) => setDraft(name)}`).

**Fix direction:** on cluster click either navigate to Search and run the query
with the answer visible, or light the group in place with a coherent status.
Do not leave the search text, answer state and visible page disagreeing.

### P1 — R250-06 Captured-site detail hides rights/terms/capture provenance and shows wrong preview copy

On captured `Quynh Cao (Zizi) - Folio` (`website_screenshot`, Awwwards listing),
the detail view:

- says `barKind Website` but has **no web browser chrome/frame** and falls back
  to a generic image zoom viewport (`Image preview of …`);
- shows font-only copy `previewHint: "Specimen sheet"` and
  `previewMeta: "Regular"`;
- shows **License: Not recorded** ("No license on record.") even though the
  asset's rights are `third-party-site`; it reads `sources[0].license` rather
  than the asset's rights;
- shows **none** of the stored capture/provenance fields: `robots`,
  `robots.txt allowed`, `terms_basis`, terms text, `third-party-site`,
  `viewport`, `pages_captured` (3 pages), `screenshot_frames` (2), canonical
  URL/source URL, `platform: awwwards`, listing URL/title, discovered date, or
  `meta_description`. Only a generic "capture" word and the H1 title appear;
- has no source/listing links (also true of curated web `Astral` and font
  `Abril Fatface`; `Astral` at least exposes URL text and Copy source URL);
- shows 0 associations and `Not analyzed yet. Concepts above come from the
  record's tags.` — honest about analysis state, but the useful deterministic
  capture facts are not surfaced.

**Impact.** Every one of the 190 captures hides the terms/provenance record that
Decision 1–3 required the pipeline to store, and misstates rights as
"Not recorded". Users cannot verify where a capture came from, when it was
discovered, or its terms basis.

**Evidence.** `real-250/ui-walkthrough.json` (`details.captured`, `details.web`,
`details.font`), screenshots `detail-captured-quynh.png`,
`detail-curated-web-astral.png`, `detail-font-abril.png`;
`app/src/asset/AssetDetail.tsx`, `AssetDetail.css`.

**Fix direction:** drive preview label/copy and license from the asset kind,
rights and capture record; render browser chrome for `website_screenshot` (or a
clear capture summary), expose robots/terms/viewport/pages/canonical/platform/
listing metadata with real links, and add source anchors to all detail kinds.
Keep the stored `terms_basis` and rights visible as first-class fields.

### P2 — R250-07 GPU-side long frames remain (R1 attributed)

R1 GPU trace (headed RTX 2060, 21.0 s, 4,338 rAF frames, categories
`devtools.timeline`, `blink.user_timing`, `gpu`, `viz`, `cc`, `toplevel`,
`disabled-by-default-devtools.timeline.frame`):

- Frame distribution: p50 **4.2**, p95 **8.3**, p99 **12.6**, max **900.2** ms;
  21 frames >16.7, 12 >25, 5 >50 ms.
- **Startup/idle settle:** one 900.2 ms frame at t=4379.1 (before hover),
  LoAF 906 ms with `scripts: []`; occurs ~1.9 s after measurement start while
  the scene settles.
- **Hover sweep:** max 24.9 ms (and 20.8 ms twice); no hover-induced 100+ ms
  frame in this trace. LoAF 116.7 ms with no scripts appeared in interaction-p2.
- **Query `didone`:** 137.5, 133.3, 75.0, 49.9 ms frames; overlapping GPU/viz
  spans show `Scheduler::RunTask` / `SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass`
  at **118.5–124.0 ms**, with `DisplayScheduler::DrawAndSwap` ~11 ms and
  `ProxyMain::BeginMainFrame` ~5–10 ms. Clear `didone` has a 133.2 ms frame
  with no large JS span (main-frame spans ≤6.8 ms).
- **Query `website`:** 45.9 / 37.6 / 33.4 / 29.1 ms frames; a 43.5 ms
  `FinishPaintRenderPass` GPU task and 10.1 ms `Layout`.
- Raw trace is 390,817,355 bytes, over the 60 MB artifact cap, so the summary
  file keeps top event totals and per-long-frame spans; raw trace was omitted.

**Conclusion.** R1 is attributed to GPU paint/render-pass and compositor work
during initial scene settle and query/clear transitions, not to React or map JS
(consistent with the earlier blur fix). It remains intermittent.

Interaction/baseline budget misses also observed:

| Run / state | p95 | longest / notable | Budget |
|---|---:|---|---|
| baseline select | **41.7 ms** | longest 54.3 ms, 3 dropped16, p99 54.3 | p95 <16.7 |
| baseline idle | 8.4 ms | **longest 129.2 ms** | longest <50 |
| interaction zoom | **25.0 ms** | longest 33.4 ms, 25 dropped16 | p95 <16.7 |
| interaction idle | 4.3 ms | **longest 650 ms** (LoAF 652.1, no scripts) | longest <50 |
| interaction hover | 12.6 ms | longest 25.1 ms, 8 dropped16, LoAF 116.7 (no scripts) | p95 <16.7, longest doc |
| interaction selectUi | 4.3 ms | longest 33.4, pointerdown input 22.7 ms; p99 25.1 | input p95 < one frame |

Most other interaction states pass at p95 4.3–8.3 ms (orbit 8.3, selectMap 4.3,
focus 8.3, fit 8.3, edgeHover 4.3, edgePin 4.3, query 4.3, queryClear 4.3).

**Evidence:** `real-250/r1-gpu-trace.json`, `interaction-p2.json`, `run.json`,
`cpu/hover.cpuprofile`, `cpu/select-ui.cpuprofile`.

**Fix direction:** investigate GPU render-pass cost during initial texture/
scene settle and query transitions (e.g., bound render-pass/texture upload and
blur/animation cost, avoid full-scene repaints) and re-run the trace plus
interaction budgets. Do not chase a React hover path.

### P2 — R250-08 Capture data quality: suspicious pages, duplicates and missing metadata

Read-only scan of the 250 assets:

- **Six suspicious captures:** `Vercel Security Checkpoint` ×3 at
  `www.makingsoftware.com`, `www.icebug.com`, `www.viget.com`;
  `Site Not Found | Framer` at `spaces.loversmagazine.com`;
  `Error, Page not found! Ups!` at `www.cultura-engiadina.ch`; plus one Wiz
  false-positive pattern match.
- Duplicate label `Vercel Security Checkpoint` ×3; duplicate host
  `www.shopify.com` ×2.
- Capture fact coverage: missing `h1` 67/190, missing `h1_font_family` 64/190,
  missing `meta_description` 29/190. All 190 captures have `pages_captured: 3`
  and `screenshot_frames: 2`.
- Rights: 60 open-licence / 190 `third-party-site`.
- Harvest rows all carry listing URL/title/discovered date; Oliver Du Puy has
  two Hoverstat source rows (`www.oliverdupuy.com`, `wip.llc`) — multiple rows
  per asset is designed, but the host duplicate and error pages need review.

**Evidence.** `real-250/inventory.json` (fact names/counts, sources/platforms,
facet coverage); read-only DB scan recorded in the pass notes.

**Fix direction:** detect error/checkpoint pages at capture time (title/body
patterns), mark/retire or re-capture the six bad rows before any further bulk
capture, and decide whether duplicate host rows are separate listings or a
dedupe bug. Missing h1/meta may be genuine for some sites; record per-kind
completeness rather than treating absence as failure.

### P2 — R250-09 Library kind taxonomy hides captures

Library reports 250 of 250 tiles, with filters `All 250 / Images 0 / Fonts 40 /
PDFs 0 / Links 210`. The 210 "Links" are 190 `website_screenshot` captures plus
20 curated `web` assets; there is no "Captured sites" filter, and Images/PDFs
show `No references match this filter.` The status filters are
`All 250 / New 250 / Enriched 0 / Review 0 / Failed 0`. This is partly a real
corpus gap (no images/PDFs remain in this library) and partly a taxonomy gap:
users cannot isolate the 190 captured pages from the 20 curated web rows.

**Evidence.** `real-250/ui-walkthrough.json` (`library.filters`,
`filterResults`, `tilesByKind`), library screenshots.

**Fix direction:** pair with R250-01's classification decision; expose a
capture/site filter (or a clear "website captures" kind group) rather than
folding captures under "Links".

### P3 — R250-10 Library tiles clip 4 px vertically

In the 80-tile sample across Library, 12 tiles had
`scrollHeight - clientHeight = 4 px` under `overflow: hidden` (max 4 px, no
horizontal loss); 18 labels clip horizontally with ellipsis (expected; full
name in title/aria-label). No body or panel horizontal overflow was found; the
Library scrolled from 0 to its max **9735 px** and wheeled back; after reaching
the bottom, 182/250 thumbnails were complete and 0 failed.

**Evidence.** `real-250/ui-walkthrough.json` (`library.sample*`,
`library.scroll`).

**Fix direction:** small CSS box/line-height correction; re-check with a scroll
through all 250 tiles.

### P3 — R250-11 Matrix failures are stale assertions (harness drift), not layout defects

`matrix.spec.ts` completed 9 viewports × 3 modes = 27 combinations at 250 nodes
with 0 errors and recorded seven failures:

- Settings controls under the corner preview at max scroll: 900×700 (3),
  1024×768 (2), 1280×720 (2), 1366×600 (4).
- Answer sheet 63 px past dock at 1366×600 in dark, light and high contrast
  (one evidence row + two chips below dock at top).

Independent verification (`real-250/ui-walkthrough.json` `matrixChecks`):

- **Settings:** `.settings-sidebar` is its own scroll container
  (`overflow-y: auto`; max-height matches room above preview: 245 / 305 / 311 /
  191 px; `scrollHeight` 441). After scrolling the sidebar to its max, **0**
  controls are under the preview at every viewport, and clicking the last
  button (`Local-only mode`) succeeds (active title `Local-only mode`).
  `matrix.spec.ts` only scrolls `.fld-page-scroll`, which Settings does not use.
- **Answer:** `.ans-body` has client 301 / scroll 428 / max scroll 127 with
  `overflow-y: auto`, `overscroll-behavior: contain`. At the top, 5 items sit
  below the dock (max 63 px past dock); after scrolling `.ans-body` to 127,
  `maxPastDock` is 0 and the evidence rows/chips are inside and hit-testable;
  wheel inside the body scrolls it. The matrix assertion compares element rects
  to the dock bottom without accounting for the internal scroller.

**Disposition:** update the matrix harness to scroll the actual containers
before judging reachability; record these as **stale assertions**, not app
regressions. No app layout fix is needed for these 7 failures. Screenshots:
`screenshots/ui-walkthrough/matrix-settings-*`,
`matrix-answer-1366x600-*`.

## 3. S1 real-corpus inventory and UI details

### Inventory (read-only)

| Item | Value |
|---|---:|
| Integrity / assets / embedded | ok / 250 / 250 |
| Kinds | 40 font, 20 web, 190 `website_screenshot` |
| Regions | Library 190, Website heroes 20, Soft digital 14, Slab & packaging 8, Didone editorial 8, Wide grotesque 6, Quiet books 4 |
| `region_defs` total | 60 (stale, no Library) |
| Layout rows / version | 250 / v45 |
| Facts | 8,367; every asset has facts (captures ~37 each) |
| Facet coverage | font 40/40, web 20/20, captures 0/190 |
| Sources / harvest rows | 251 / 191 (Hoverstat 62, Httpster 44, Best Website 35, Awwwards 30, Recent 20) |
| Hidden / superseded / retired | 0 / 0 / 0 |
| Missing thumbnails | 0 |
| Duplicate canonical captures | 0 |
| Jobs (audit copy) | 250 queued (live 202), 0 leased/done; 0 hypotheses / conflicts / corrections |
| Queue | 206 rows: captured 191, skipped 6, pending 9 (all Hoverstat; rows without state) |

### Query walkthrough (headed production build)

First query 16,648 ms; later queries 374–482 ms:

| Query | Grade / title | Lit | Evidence | Chips |
|---|---|---:|---:|---:|
| portfolio | thin / portfolio | 1 | 1 | 0 |
| editorial | nothing exact / Didone editorial | 3 | 3 | 4 |
| minimal | nothing exact / Didone editorial | 3 | 3 | 4 |
| dark | thin / dark | 1 | 1 | 0 |
| sans | thin / Soft digital (runner-up Wide grotesque 83%) | 12 | 6 | 4 |
| didone | thin / Didone editorial | 8 | 6 | 2 |
| dithering | nothing exact / Didone editorial | 3 | 3 | 4 |
| red | nothing exact / Didone editorial | 3 | 3 | 4 |
| halftone | nothing exact / Didone editorial | 3 | 3 | 4 |
| website | thin / Website heroes | 20 | 6 | 2 |
| 3d | thin / 3d | 2 | 2 | 0 |

### Pages and detail checks

- **Upload:** 0 capture cards; empty copy "No captures yet. Drop a file or add a
  URL and it will show up here."; URL placeholder `https://example.com/editorial`.
- **Approve:** 0 rows; filters All 0 / Uncertain 0 / Conflicts 0 / Not merged 0
  / Failed 0; "Nothing in the queue. New claims will land here after an agent
  batch."
- **Audit:** Assets 250, Edges 620, Weak links 0, Sourced 250; Enrichment Pending
  250, Leased 0, Done 0, Failed 0, Runs 0, Enriched assets 0; no batch, no
  leases, 0 weak-edge buttons.
- **Settings:** 8 sections (Model and provider, Budget, Privacy, Map appearance,
  Analysis depth, Taxonomy, Export and backup, Local-only mode); edge brightness
  slider works; Escape returns to the map; preview at (20,700)-(300,880).
- **Curated web `Astral`:** web browser frame with URL
  `https://html5up.net/uploads/demos/astral/`, Copy source URL, License
  `Creative Commons Attribution 3.0 (CC BY 3.0)`, measured Pixels/dHash/H1 type
  + 5 palette swatches, 2 record associations (Hero/Composition,
  Website/Format, "Set on the record, not proposed by the agent."), no links.
- **Font `Abril Fatface`:** specimen preview, License SIL Open Font License 1.1,
  measured Family/Weight/Width/Glyphs, 2 record associations (Type specimen/
  Format, Didone/Type class), no links.
- **Captured `Quynh Cao (Zizi) - Folio`:** details in R250-06.
- **Find similar:** toast "Found 20 visually similar references".

## 4. S2 performance results

### Startup and bundle (`startup-p1.json`)

| Measure | Cold | Warm |
|---|---:|---:|
| FCP | 164 ms | 100 ms |
| Canvas visible | 239.8 ms | 147.2 ms |
| `/assets` response | 251.3 ms | 219.7 ms |
| 250 nodes present | 586.8 ms | 440.6 ms |

Baseline run: FCP 372 ms, canvas 472.4 ms, `/assets` 331.8 ms, 250 nodes
947.1 ms, input-to-answer 1,408 ms; 0 errors. Cold long tasks: 65, 59 and
101 ms (bootstrap, Pixi init, scene spread/packing; attributable app functions
~15 ms max). Warm long task: 72 ms. Bundle: JS 1,159,761 B raw / 332,112 B gzip;
CSS 116,917 B / 16,984 B gzip; 76 font files 1,700,676 B raw, 38 faces loaded
on first screen. No bundle-size regression flagged.

### Baseline frame scenarios (`run.json`)

| Scenario | p50 | p95 | p99 | Longest | Dropped16 |
|---|---:|---:|---:|---:|---:|
| idle | 4.2 | 8.4 | 12.5 | **129.2** | 2 |
| orbit | 8.2 | 8.4 | 12.6 | 12.6 | 0 |
| zoom | 4.2 | 8.3 | 8.4 | 12.5 | 0 |
| hover | 4.2 | 4.3 | 8.4 | 16.7 | 0 |
| select | 4.2 | **41.7** | 54.3 | **54.3** | 3 |
| query | 4.2 | 4.3 | 8.4 | 16.7 | 0 |

### Interaction (`interaction-p2.json`)

p95 / longest in ms: idle 4.3 / 650 (LoAF 652.1 + 83.5, scripts []); orbit
8.3 / 12.6 (LoAF 199.7); zoom **25.0** / 33.4 (25 dropped16); hover 12.6 /
25.1 (8 dropped16, LoAF 116.7); selectMap 4.3 / 8.4; selectUi 4.3 / 33.4
(input pointerdown 22.7 ms); focus 8.3 / 12.5; fit 8.3 / 12.5; edgeHover 4.3 /
16.7 (LoAF 109); edgePin 4.3 / 4.3; query 4.3 / 16.7; queryClear 4.3 / 16.6.
Hover CPU top self-times: `(program)` 955.9 ms, `(idle)` 419.4, `g` 100.3,
`render` 74.6, `rebuildSpatialIndex` 48.2, `collectRenderablesSimple` 47.2,
`drawEdges` 15.7.

### Clarity (`clarity-p3.json`)

250 placed, 120 edges, 0 errors; luminance over exposed map (0.02–0.55 ×
0.12–0.90):

| State | Mean | p99 | <8/255 | >200/255 |
|---|---:|---:|---:|---:|
| home region dark | 20.0 | 155.7 | 0% | 0% |
| home dots fallback dark | 20.0 | 155.7 | 0% | 0% |
| home region dark, edges 3× | 20.5 | 158.9 | 0% | 0% |
| library dots dark | 18.3 | 148.6 | 0% | 0% |
| region thumbs dark | 40.8 | 255 | 0% | 9.3% |
| asset tier dark | 89.4 | 255 | 2.3% | 24.9% |
| selection asset dark | 101.5 | 246 | 0% | 16.4% |
| query didone dark | 20.2 | 155.6 | 0% | 0% |
| home region light | 238.3 | 243.1 | 0% | 97.6% |
| asset tier light | 236.9 | 243.1 | 0% | 97.3% |

### Read surfaces (`read-surfaces-p4.json`)

Passed in 22.6 s, 0 errors. Contrast 0 failures on all 14 measured surfaces
(417 measured text rows in total across surfaces; counts per surface 2–38).
No page horizontal overflow; Library scroll max 9735 px, wheelable; detail
opens focus on `.asset-close` and Escape returns focus to the evidence row or
tile; source popover 1 row, not clipped, 0 focusable rows; Answer/evidence
honesty: tile/evidence labels match sidecar exactly, no fixture copy; Upload 0
cards, Approve 0 rows, Audit 250 assets / 620 edges / weak 0 / Sourced 250,
Enrichment Pending 250 / Enriched 0, Settings 8 sections; near-miss copy uses
labels ("Looks close, but is didone, not grotesque."), no raw slugs.

### Memory (`memory-p6.json`)

10/10 laps opened both details; heap 12,679,356 → lap-5 15,747,960 → lap-10
16,131,856 → idle-45s 15,752,372 bytes. Warm heap growth **0%** (lap 5→10
+2.4% raw is below warmed-drift gate); DOM 1,073 stable; textures 5 → 264
(delta 259, all 250 previews + edge textures), warm texture drift 0; 250
thumbnails ready; 120 edges; p95 4.3 ms; failures/errors `[]`.

### Camera (`camera-p5.json`)

Passed heading 1440×900, 250 nodes, 0 errors: fit defaults
zoom 0.559/yaw 0.62/pitch -0.34/pan 0; pan moves to -227.5/-109.6; clamps hold
at pushed limits with 242 nodes on screen; pointer-anchored zoom drift 1.44 px;
pitch stops ±1.25 rad; pivot orbit drift 1.23 px; Fit restores home.

### Matrix (`matrix-p5.json`)

9 viewports × 3 modes (dark/light/high) completed with 0 errors; seven failures
are stale harness assumptions verified in R250-11. Other checks: reduced motion
fresh `media: true`, dataset true, scene reduced, 0 long animations; persisted
motion stays `"system"`; first click after page swap lands in 1 attempt at every
viewport (162–185 ms); preview reach at Library end 0 controls covered at all
viewports; first-run step 03 not clipped interactively after scroll; skip link
focuses at top.

### Scale (`scale-250.json`) — **FAILED**

See R250-03. `expected 250 distinct marks, received 168`. Failure is retained;
the gate is parameterized (default remains 500) and must not be weakened.

### Sidecar endpoint microbench (`real-250/sidecar.json`)

| Probe | n | p50 | p95 | max | Notes |
|---|---:|---:|---:|---:|---|
| `/assets` | 10 | 186.6 ms | 225.3 ms | 225.3 ms | payload 1,442,392 B, 250 items |
| `/layout` cached | 10 | 5.7 ms | 30.3 ms | 30.3 ms | 250 rows, v45, 34,304 B |
| `/edges` | 10 | 21.0 ms | 31.8 ms | 31.8 ms | 620 items, 151,155 B |
| `/query` lexical | 6 | 12.1 ms | 38.9 ms | 38.9 ms | portfolio 38.9, editorial 12.0, sans 10.4, didone 14.1, minimal 12.1, dark 12.7 |
| `/query` embedding (first) | 1 | — | — | **14,521.5 ms** | cold torch/CLIP path |
| `/query` embedding (warm) | 2 | 40.1 ms | 45.6 ms | 45.6 ms | |
| `/similar` | 5 | 28.3 ms | 167.1 ms | 167.1 ms | first 29.9 ms; 20 items |
| 250 concurrent thumbnails | 250 | 81.2 ms | 99.9 ms | 134.5 ms | 250×200, 0 failures, 2,888,182 B, wall 722.5 ms |

Cold sidecar startup (`ready` to health) 1.36–1.61 s; runtime wrapper logs show
the copy has 250 assets / 250 embedded / 250 layout rows.

## 5. Item ledger dispositions

### A-001 – A-017 (all fixed in `15cde05`; real-250 regression sweep)

| ID | Real-250 disposition |
|---|---|
| A-001 panel blur hover | **Pass regression**: hover p95 4.3 baseline / 12.6 interaction, longest 16.7 / 25.1; R1 trace hover max 24.9; no 96–217 ms blur hitch. Residual long frames tracked in R250-07. |
| A-002 selection paint | **Pass with R250-07 residual**: interaction selectMap p95 4.3 / longest 8.4; selectUi p95 4.3 / longest 33.4 / pointer input 22.7 ms; baseline select p95 41.7 / longest 54.3 (budget miss). |
| A-003 blank field | **Pass**: home p99 155.7 dark / 243.1 light; asset tier p99 255; 250 placed, 0 errors. |
| A-004 sidecar cold start | **Pass for startup** (1.36–1.61 s ready, was 11.5–14.5 s); new cold-query cost is R250-04. |
| A-005 first query paint | **Pass for paint** (interaction query p95 4.3, longest 16.7; clear 16.6); wall-clock first query is R250-04. |
| A-006 theme menu closes | **Not re-run directly** in this pass (fixture e2e not rerun); prior revalidation fix stands; no menu/theme errors in matrix/settings. |
| A-007 fixture provenance | **Pass**: read-surfaces honesty clean; no fixture strings; provenance says "Not analyzed yet." (capture metadata gap is R250-06). |
| A-008 contrast | **Pass**: 14/14 measured surfaces 0 failing rows. |
| A-009 near-miss copy | **Pass**: near-miss reasons use labels, no raw slugs; e.g. didone/humanist sans/grotesque. |
| A-010 focus on close | **Pass**: evidence row and Library tile regain focus after Escape. |
| A-011 high contrast control | **Pass in matrix/read-surfaces**: 27/27 mode combinations rendered, Settings Map appearance section present; prior control verified in revalidation. |
| A-012 answer overflow | **Pass behavior; stale harness**: `.ans-body` scrolls (client 301 / scroll 428 / max 127); reaches all evidence/chips; matrix assertion does not account for scroller. |
| A-013 first click after page swap | **Pass**: 1 attempt at all 9 viewports (162–185 ms). |
| A-014 reduced motion | **Pass**: fresh system motion honored, 0 long animations; persisted `motion: "system"` remains responsive to scene. |
| A-015 empty first run | **Pass**: no clipped interactive under preview after scroll; skip link present; matrix `clippedInteractive: []`. |
| A-016 settings sidebar preview | **Pass behavior; stale harness**: sidebar scrolls independently (245/305/311/191 px), 0 controls under preview after scroll, last button clickable at all 4 short viewports. |
| A-017 thumbnails after cache | **Pass**: 250 previews ready at lap 5–10, warm texture drift 0, 0 failed thumbnails. |

### Residuals and other items

| Item | Disposition |
|---|---|
| R1 rare render long frames | **Attributed (GPU paint/render-pass)**; open as R250-07 (P2). Initial settle up to 900 ms, query 133–137 ms; hover clean in this trace. |
| R2 edge hover unreachable at fit | **Accepted / pass**: zoom-in-only affordance; interaction edgeHover p95 4.3, edgePin 4.3. |
| R3 selected-card contrast | **Pass**: 0 contrast failures on all surfaces. |
| R4 decorative divider | **Pass**: contrast sampling skips aria-hidden; 0 failures. |
| R5 zoom control clip | **Pass**: read-surfaces no clipped controls. |
| Matrix 7 findings | **Not defects**: stale Settings/answer scroll assertions (R250-11); update harness. |
| Scale residual orbit collisions | **Open on real 250** as part of R250-03; 3D separation still holds (39.3 min gap, 0 pairs <30). |
| Scale spec hard-coded 500 | **Parameterized** in uncommitted `app/audit/scale.spec.ts` (default 500); real-250 gate added and currently fails as reported. |
| Harness drift | Memory warmed thumb check fixed; matrix still needs stale Settings/answer scroll assertions fixed; field/viewports fixture suites were not rerun in this real-250 pass. |
| 9 pending Hoverstat queue rows | **Pending** (206 queue rows: 191 captured, 6 skipped, 9 pending). Leave pending unless a capture batch is requested. |
| SiteInspire 429; SiteInspire/Httpster DOM selectors | **Blocked**; not part of app fixes; no harvest run in this pass. |
| N8 timed 12-task human pass | **Pending** (requires a person). |
| Sidecar freeze + `fovica-mcp` on PATH | **Open**, unchanged; defer unless approved. |
| Random per-launch token; live-sidecar integration test | **Open**, unchanged; potential F6 if approved. |
| Six-image OpenCode spike | **Unrun**; 202 live queued jobs (250 audit copy), 0 hypotheses/conflicts/corrections; report only, no live model call. |
| `graphify` scratch files | `sidecar/reorder*.py` absent; `app/audit/probe.spec.ts` is a tracked diagnostic probe, not removed. |

## 6. Accepted residuals and open decisions

- **Accepted residuals:** orbit projection collisions on flattened views (3D
  separation holds); h1/meta absence on some captured sites (genuine omissions
  possible); no images/PDFs in the 250 library; edge tooltips zoom-in-only.
- **Not accepted:** stale `region_defs` (R250-02), scale gate failure
  (R250-03), cold first query (R250-04), Clusters click inconsistency (R250-05),
  captured detail omissions (R250-06).
- **Open decision required:** R250-01 option (a) deterministic facets/regions
  from measured facts vs (b) enrichment-only with explicit "not analyzed yet"
  in Search/Library/Clusters. Fix ranking above assumes this decision is made
  first.
- No app or DB changes were applied during S0–S2; uncommitted harness/doc
  changes remain as they were (`app/audit/scale.spec.ts`, `audit/real250_*.mjs`,
  `audit/real250_probe.py`, docs/evals artifacts). No commit made.

## 7. Artifact index

All under `audit/artifacts/2026-12-18_real250/` unless noted:

- `run.json` — baseline P0, 250 nodes, 0 errors.
- `startup-p1.json`, `startup.json` — cold/warm startup, bundle, long tasks.
- `interaction-p2.json`, `interactions.json`, `cpu/hover.cpuprofile`,
  `cpu/select-ui.cpuprofile`, `profile.cpuprofile` — P2 frames/CPU.
- `clarity-p3.json`, `screenshots/clarity/` — P3 tiers and luminance.
- `read-surfaces-p4.json`, `surfaces.json`, `screenshots/read-surfaces/` — P4.
- `matrix-p5.json`, `screenshots/matrix/` — 27 mode/viewport combinations.
- `memory-p6.json`, `screenshots/memory/` — 10 laps + 45 s idle.
- `camera-p5.json`, `screenshots/camera/` — camera gestures.
- `scale-250.json`, `screenshots/scale/` — real-250 scale gate (failed).
- `real-250/inventory.json` — read-only DB inventory.
- `real-250/sidecar.json` — endpoint microbench and cold/warm query.
- `real-250/ui-walkthrough.json`,
  `screenshots/ui-walkthrough/` — S1 UI walkthrough + matrix verification (37
  screenshots).
- `real-250/r1-gpu-trace.json` — R1 GPU trace summary (raw 390,817,355 B trace
  omitted over 60 MB cap).
- `evals/report.md` (repo root) — real-250 failing eval report.
- `sourcing/backups/20261218-025911/` — S0 backup.
