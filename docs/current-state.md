# Fovica — current state and next slices

Updated 2026-12-23. All stability and security findings from the
[2026-12-22 audit](audit/2026-12-22-stability-security.md) are fixed. Fovica has
a Windows installer that needs no Python; the [plan](installer-plan.md) says how
it was tested and what follows. On that code: 219 sidecar
tests, 77 browser tests (256 and 78 on 2026-12-23), the eval gate, the scale gates at 250 and 500
references, and a run of the real desktop app all pass. Older results below are
kept as history.

This file records what the working tree actually does, then
breaks the remaining work into slices. It supersedes older status claims where
they disagree.

Phase 0's map, window, desktop runtime, document spine, deterministic fact
store, answer surface, enrichment loop, review/correction path and URL sourcing
pipeline are built. Phase 1's decision-6 map proof at 500 nodes is met against
a synthetic library (§7.1), and the real library has reached **250 assets, all
embedded** (§7.2). The S0–S2 measurement pass on that real library is complete:
it **fails** the eval gate and the real-250 scale gate, and its ranked findings
await approval before any S3 fixes. The answer card is verified against the
synthetic fixture and the Python engine against the committed corpus manifest;
the N8 timed human pass is still pending.

---

## 1. Verified in this pass

| Check | Result |
|---|---|
| `npx tsc -b` | Pass |
| `npm run build` | Pass (no chunk-size or ineffective-dynamic-import warnings) |
| `npm run lint` | Pass; warnings only (pre-existing, plus deliberate effect dependencies) |
| `cargo check` (`app/src-tauri`) | Pass |
| Playwright `field.spec.ts` + `viewports.spec.ts` | **64 of 64 pass** in 3.9 min |
| `python evals/run.py` | **PASS** — mean rank 1.00, state 12/12, stable 12/12, dead ends 0, parity 12/12 |
| `graphify update . --no-cluster` | Pass; 2,871 nodes / 5,610 edges, AST-only |
| `python -m compileall sidecar/fovica` | Pass |
| Sidecar tests (`python -m pytest tests -q`) | **52 pass** (29 existing + 10 enrichment + 4 MCP/stdio + 8 review + 1 conjunction/origin regression) |
| Audit P0 baseline (real DB, production build) | **Pass** in 5 runs: 120 nodes, no fixture rows, 0 console/page/network errors; startup and frame artifacts under `audit/artifacts/` |
| `fovica.backfill --facts` on the real DB | 120 assets / 4,082 facts; 40/40 font families, weights and widths match the manifest; palette + dHash on 80 rasters |

The suite passes against the synthetic fixture: it runs at `localhost:5173`
with no sidecar on `127.0.0.1:8765`. Starting the sidecar switches the app to
the real corpus. Seed rows store `local/corpus`, so both query engines recover
the origin host from the source URL and keep an Internet Archive item id as its
own publication; the fixture keeps its synthetic origins. In both modes the
panel's number counts exactly the rows the field lights. Run the e2e suite
Vite-only.

`graphify` was refreshed with `--no-cluster`, which re-extracts code through the
local AST and does not call an LLM or analyse documents. Two scratch files,
`sidecar/reorder.py` and `sidecar/reorder2.py`, fail AST extraction and should
be removed or ignored.

---

## 2. What is built

### Shell and surface

- One screen: full-bleed PixiJS field on the left, one library window on the
  right. No second panel, no floating left controller.
- Search is the side-window page. Library, Clusters, Upload, Approve, Audit and
  Settings take over the screen; the map shrinks to a 280×180 live corner
  preview and returns home on click or Escape.
- Page changes run inside `document.startViewTransition` and respect reduced
  motion.
- Persistent search sits under the navbar on every page. Typing from another
  page returns to Search.
- Detail opens inside the same window on any page.
- Navbar: Search, Library, Clusters, Upload, Approve, Audit. Settings is in the
  header menu.

### Field

- Pixi 3D field; world positions come from sidecar `layout_rows` (`x`, `y`, `z`
  in `[-1, 1]`). `scene.ts` maps layout `z` to 260 world units.
- Sidecar distributes group centres through a spherical volume and fills 3D
  lobes; the renderer packs node pairs across x/y/z with `MIN_GAP = 40`.
- Perspective camera, orbit, wheel zoom, click select, double-click focus, Fit.
- Crisp dot texture; only the selected node glows. Decorative dust was removed.
- Edge web capped at the strongest 480 links; local links are stronger than
  cross-group links.
- Lit subgraph comes from `ClusterResult.memberIds`.

### Window and pages

- Reference mosaic with kind filters, stable shuffle, Library sort options (latest first, last choice remembered) and
  detail-in-window.
- Clusters page: one strip per group, click to light the group on the map,
  double-click to rename. Names persist in local storage.
- Audit page: asset/edge/weak-link/source counts and a weak-edge list.
- Approve page: one reference at a time with a large picture, editable title and
  note, unsure tags first, saved progress and undo for every step.
- Tags: hue and color treatment are measured from the pixels. The real library has
  244 visible references and 6 hidden broken captures since 2026-12-23
  ([details](audit/2026-12-23-tags-and-review.md)).
- Upload page: drag/drop, URL field and file picker shell.
- Settings page: local-only framing, provider/budget/depth/taxonomy/backup
  sections. Settings persist in local storage.
- Desktop-only: no accounts, sync, sharing or mobile layout.

### Answer surface

- A query opens a sheet from the bottom of the one right-hand window, over the
  reference mosaic. The mosaic keeps a measured bottom gap so its last row can
  clear the sheet; hiding the sheet leaves a "Show answer" pill.
- The sheet shows a typographic grade word with a hairline strength rule, the
  answer name, labelled counts, one confidence sentence, evidence rows
  (thumbnail + label + reason), facet chips that append to the query, a
  collapsed near-miss disclosure and a runner-up footer that stays pinned while
  the evidence scrolls. With no runner-up it says so instead of hiding.
- `thin-conjunction` reads `0 full matches · N partial`; `nothing` reads
  `0 matches · nearest N`. The field lights exactly `memberIds` in every case,
  so the card's count and the map's highlighted set are the same rows.
- The source count opens a popover of the member rows' real hosts and
  collections. Clicking evidence or a near-miss opens the reference and selects
  its node.

### Sidecar

FastAPI on `127.0.0.1`, SQLite with WAL. Endpoints:

- `/api/v1/health`
- `/api/v1/assets`, `/assets/{id}`, `/similar`, `/thumbnails/{id}`
- `/api/v1/layout`, `/layout/recompute`
- `/api/v1/query`
- `/api/v1/edges`, `/edges/{a}/{b}/explain` (explain returns empty data)
- `/api/v1/ingest/images`, `/fonts`, `/pdfs`, `/urls`

Ingest pipelines:

- Images: SHA-256, copy into `library/originals/aa/…`, 512 px WebP preview,
  dimensions, quantised dominant colour, LAB k-means palette, 64-bit dHash,
  CLIP embedding.
- Fonts: `fontTools` family/subfamily/weight/width/axes/glyphs/licence plus a
  Pillow specimen preview.
- PDFs: `pypdfium2` render at 150 DPI, first 50 pages, text extraction, page
  facts and the rendered page's palette/dHash.
- URLs: scheme and private-IP checks, installed Edge through Playwright capture at
  1440×900 (viewport + page clipped to three screens), title/meta/h1 styles,
  palette and dHash. A private host or capture failure rejects the import.

Cluster engine is ported to Python (`sidecar/fovica/cluster/engine.py`) and
mirrored by `app/src/lib/query.ts`. Both implement the five grades
(`strong`, `emerging`, `thin`, `thin-conjunction`, `nothing`) and the
never-empty chain. A local engine answers immediately, then the sidecar
replaces it when available.

### Corpus and vocabulary

- 60 manifest rows: 40 font specimens and 20 website captures. Open licences
  only. The 40 artwork images and 20 PDF pages were removed on 2026-12-16 so the
  map is a design reference library rather than a general image collection.
- Closed facet dictionary v2: 9 facets / 84 values with aliases, rules and
  query expansions.
- Groups and facets are derived from curated manifest `demo_tags` and
  deterministic `facts` (`sidecar/fovica/taxonomy.py`), not from an enrichment
  agent.

---

## 3. Slice status against S0–S9

| Slice | Status | What exists | What is missing / acceptance gap |
|---|---|---|---|
| **S0** Corpus + dictionary | **Partial** | 60 rows, source metadata, dictionary v2, verify script | No hand-labelled 20-asset gold set; the 12 eval queries are not verified by hand |
| **S1** Library spine | **Partial** | Tauri 2 shell, React, FastAPI, SQLite/WAL, file picker, ingest endpoints; Tauri spawns/stops the Python sidecar on a per-launch loopback port with a fixed `dev` token and app-data DB/library; SHA-256 document dedupe, picker + drag-drop + clipboard import, URL field, persisted status badge and Library status filter | Sidecar is not yet bundled/frozen; assets are still keyed per page, not by `assets.sha256` unique (dedupe lives in `documents`) |
| **S2** Deterministic facts | **Done** | `fact` table (one row per measurement, multi-value ordinals); image LAB k-means palette (k=5), 64-bit dHash and dominant colour; fontTools family/weight/width/licence; per-page PDF facts; Playwright 1440×900 viewport + 3-screen capture with private-host blocking; facts returned by `/assets` and shown in AssetDetail; `python -m fovica.backfill --facts` fills seeded rows | Facts are local; the MCP enrichment loop does not read them yet (N5) |
| **S3** MCP enrichment | **Done** | Stdio shim (`fovica_next_batch`, `fovica_submit_result`, `fovica_fail_job`), one job per asset with 15-minute leases, homogeneous six-asset batches, structural/vocabulary/fact gates, one repair round, hypothesis promotion inside cardinality, abstain and `failed_permanent`, Audit status; offline tests drive 20 assets and the failure paths | The live six-image OpenCode spike is still unrun; offline tests prove wire shape, not model ordering |
| **S4** Cluster engine | **Partial** | Python engine + TS fallback; five grades; never-empty chain; evidence, runner-up, near-misses and facet chips; both engines take the live region list; `test_cluster.py` runs the 12 labelled queries and asserts count/member parity | No shared Python/TS parity fixture; the 12 queries are exercised in Python only |
| **S5** Map surface | **Done** | 3D layout, camera, depth sort, packing, selected-only glow, click/hover, fit; semantic tiers (dot < 0.4, 512px thumbnail 0.4–1.2, enlarged thumbnail > 1.2), 120/24/6 edge budgets, dashed trait/group edges, shared-facet tooltip + live region, 3% region wash, query-winner/selected hull, 85-tick lens with exact home restore, world-grid hit testing | Live 120-node tuning and original-resolution assets remain deliberately out of scope |
| **S6** Cluster card + inspector | **Done** | Answer sheet with grade, labelled counts, confidence sentence, evidence rows, facet chips, source popover, near-miss disclosure and a pinned honest runner-up footer; `nothing` still names its nearest rows; asset inspector stays in the window | Clusters page is still group strips, not cluster cards |
| **S7** Review | **Done** | Derived four-section queue (uncertain, fact conflict, not-merged, `failed_permanent`), per-claim accept/reject/edit/retry, batch actions by section, durable `correction` writes, facet removal and conflict override; survives restart and is not resurrected by a later run | Not-merged rows are informational only; retry resets the budget but does not change the agent prompt |
| **S8** Eval harness | **Done (proxy gate)** | `evals/` copies the real DB, runs the real sidecar and the app engine over the same rows, and scores 12 labelled queries; mean rank 1.00, parity 12/12 | The 12-task timed human pass is still pending |
| **S9** Shell + first run | **Done** | Three-step first run (add, enrich with the exact OpenCode command to copy, ask) with a labelled cluster-card anatomy; production shows no fixture rows; every page has an honest empty state; post-N10 the dev fixture is labelled | A packaged build still needs `fovica-mcp` on PATH |

---

## 4. Cross-cutting gaps

1. **The desktop runtime is now wired.** Tauri spawns `python -m fovica` on a
   free loopback port, reads the ready JSON, hands base URL + token to the
   webview, and kills the child on exit. `sidecarBase()` follows the chosen port;
   thumbnail URLs are relative and prefixed by the renderer. Dev uses a fixed
   `dev` token (random per-launch tokens are still a release task) with DB and
   library under `%APPDATA%\com.fovica.app`.
2. **The fixture no longer masks integration by default.** With a sidecar and a
   seeded library the app renders the real 60 assets; the fixture remains only
   as the no-sidecar fallback. There is still no automated integration test
   against the live sidecar.
3. **The answer now has receipts.** The right window renders the full cluster
   card: grade, labelled counts, confidence sentence, evidence rows, facet chips,
   source popover, near-miss disclosure and a pinned runner-up. The next gap is
   renderer confidence: the card is calibrated on the synthetic fixture, and the
   real corpus has a single `local/corpus` origin per row, so its grades stay
   thin until real multi-host sources are imported.
4. **Facets can be enriched, and review writes are durable.** `taxonomy.facets_for()`
   still seeds curated tags, but the MCP loop writes `hypothesis` rows and
   promotes accepted claims into `assets.facets_json`; review writes `correction`
   memory. The missing proof is a live model run, not the database shape.
5. **Review is derived, not materialised.** The four sections come from
   `hypothesis`, `conflict` and `job` rows, so accept/reject/edit/retry change the
   next query immediately and survive restart. The fixture queue remains only as
   the no-sidecar fallback.
6. **No evaluation.** There is no `evals/` directory and no record of the 12
   query outcomes against the real corpus.
7. **Housekeeping.** Scratch files (`app/e2e/probe.spec.ts`,
   `sidecar/reorder.py`, `reorder2.py`) are removed. The thumbnail concurrency
   error (`sqlite3.InterfaceError`) is fixed with one SQLite connection per
   thread; 120 concurrent thumbnail requests now all return 200.
8. **Dependency manifest drift.** `sidecar/pyproject.toml` now declares
   `numpy`, `pypdfium2` and `playwright` alongside FastAPI, Uvicorn, Pydantic,
   Pillow and fontTools. Fixed 2026-12-22: `torch`, `torchvision` and
   `transformers` were declared too (since replaced by ONNX Runtime), and `sidecar/requirements.lock` holds the
   exact tested versions for `sidecar/.venv`.

---

## 5. Next slices

IDs are new (`N1`–`N10`) so they do not collide with the original build plan.
Each slice ends in something visible or checkable.

### N1 — Desktop runtime truth (unblocks the rest) — **Done (dev)**

- Tauri spawns `python -m fovica` on a free loopback port, reads the ready JSON,
  hands base URL + token to the webview, and kills the child on exit. `FOVICA_PYTHON`,
  `FOVICA_SIDECAR_DIR`, `FOVICA_DB`, `FOVICA_LIBRARY` and `FOVICA_SEED_CORPUS`
  override the defaults for testing.
- Fixed `dev` token in dev; DB and library live under `%APPDATA%\com.fovica.app`.
  A Tauri-only header panel shows status, port, pid, paths and a restart action.
- Sidecar starts in <1s (lazy heavy imports), persists CLIP embeddings during seed
  (likeness edges now populate: 88 on the 120-asset corpus), and uses one SQLite
  connection per thread (no more `InterfaceError` under concurrency).
- **Verified:** cold `tauri dev` spawns the sidecar; health reports the real port;
  all 120 thumbnails return 200 under concurrent load; `didone` query returns
  `thin / 19 refs`; closing the app leaves no sidecar process.
- **Still open:** bundle/freeze the Python sidecar and its dependencies; use a
  random per-launch token; add an automated live-sidecar integration test.

### N2 — Library spine and dedupe — **Done**

- A `documents` table keyed by SHA-256 represents one imported file or URL. An
  image or font is one asset pointing at its document; every page of a PDF is an
  asset pointing at the same document row, so a multi-page file cannot be
  imported twice. Dedupe is a pre-extraction hash check in `fovica.library`.
  (The plan named `assets.sha256` unique; a page-level asset cannot be unique by
  document hash, so the hash lives on `documents` and `assets.document_sha`
  links to it.)
- The picker, Tauri drag-drop and clipboard paths/URLs all post to the four
  ingest endpoints. A duplicate merges a new `asset_sources` row and keeps the
  original metadata. URL import stores metadata plus a best-effort OpenGraph
  thumbnail; full Playwright capture remains N3.
- `assets.status` is surfaced as a badge in the detail view and as a status
  filter on the Library page.
- Seeded rows are backfilled from the manifest hash on startup and by
  `python -m fovica.backfill`; the migration adds `document_sha` before creating
  its index, so an old dev database migrates in place.
- **Verified:** `sidecar/tests` 5 pass (image dedupe + source merge, reopen
  persistence, PDF pages share one document, legacy-DB migration, seeded
  backfill). The real app-data DB migrated to 120 documents with all 120 assets
  linked; re-importing a corpus image returned a duplicate and added no asset.
  Playwright 53/53 passes against Vite alone (the synthetic fixture is the
  canonical e2e source; with the sidecar running the same query answers from the
  real corpus and its single `local/corpus` origin, so the fixture-calibrated
  counts differ).

### N3 — Deterministic facts, persisted — **Done**

- `fact` is one row per measurement: `asset_id`, `name`, `value`, `unit`,
  `source`, `confidence`, `version`, `ordinal`, `created_at`. Palette entries
  and variable-font axes share a name and use `ordinal`, so a palette rebuilds
  exactly. `AssetRepo.replace_facts` makes re-extraction idempotent.
- Image: deterministic LAB k-means (k=5, farthest-point init, Lloyd, ties to the
  lowest index) with a representative hex, LAB centroid and share; a 64-bit
  dHash; the old 16-bin dominant colour is kept alongside. Owned by
  Pillow/numpy.
- Font: `read_font` reads family/subfamily/weight/width/axes/licence/designer
  from the file. A font with no name table has no family fact; the display label
  may fall back to the filename, the fact never does.
- PDF: per-page number/count/DPI/px, text character and word counts, has-text,
  plus the rendered page's palette and dHash. URL: installed Edge through Playwright at
  1440×900, a viewport PNG, the full page clipped to 2700 px, title/meta/canonical,
  computed h1 styles, palette and dHash. Private/loopback hosts are refused
  before launch and re-checked for redirects and subresources.
- `python -m fovica.backfill --db <db> --corpus <corpus> --facts` measures the
  real files, runs migrations first, and writes facts for seeded rows.
- `/assets` and `/assets/{id}` return `facts`; AssetDetail renders a measured
  block (family/weight/width, pixels, dHash, page/text, palette swatches). The
  synthetic fixture has no facts, so the block is dormant in Vite-only e2e.
- **Verified:** `sidecar/tests` 12 pass. All 40 font specimens report the
  manifest's family, weight and width; a name-stripped font yields no family
  fact; palette/dHash are byte-identical across runs; `127.0.0.1`, `localhost`
  and `[::1]` URLs raise before a browser starts; facts survive close/reopen and
  a duplicate import adds no rows. The real DB holds 4,082 facts for 120 assets
  (font 1,043 / image 1,520 / PDF 780 / web 739), 0 font mismatches, and palette
  + dHash on 80 rasters. Live captures of `example.com` and `python.org`
  succeeded (python.org clipped to 2700 px with h1 styles). The API returned
  facts for all 120 rows. Playwright remains 53/53 Vite-only.
- **Open:** robots.txt is not consulted; a site that allows the request is
  captured. Only a computer without Edge needs Chromium, installed once with
  `python -m playwright install chromium` (the dependency is declared).

### N4 — Answer surface (cluster card) — **Done**

- The sheet rises from the bottom of the one right-hand window over the reference
  mosaic: a typographic grade word with a hairline strength rule, the answer name,
  labelled counts, one confidence sentence, evidence rows (thumbnail + label +
  reason), facet chips, a collapsed near-miss disclosure and a pinned runner-up
  footer. Hiding it leaves a "Show answer" pill; the mosaic gets a measured
  bottom gap while it is open.
- `thin-conjunction` reads `0 full matches · N partial`; `nothing` reads
  `0 matches · nearest N` and still lists the nearest rows with a
  "Nearest reference" reason. The panel is never empty.
- Clicking an evidence row or a near-miss opens the reference and selects its
  node. The facet chips append to the typed query and re-run it in place. The
  source count opens a popover of the member rows' real hosts and collections.
- The Python engine and the local TS engine both take the live region list; the
  local engine derives regions from the loaded assets instead of `MOCK_REGIONS`.
  `memberIds` is always the exact set counted by `stats.references`, `partial` or
  `nearest`, so the map's lit set and the card's number cannot disagree.
- The conjunction definition is now "no single reference carries both anchors"
  (zero full matches), not "fewer than two", so one full match stays a thin
  answer rather than a false conjunction.
- **Verified:** `sidecar/tests` 29 pass, including 17 cluster-engine tests that
  run the 12 labelled corpus queries and assert count/member parity, conjunction
  partials and honest `nothing`. Playwright is 57/57, including four answer tests
  (full sheet + hide/reopen + chip refine, conjunction partials, nothing/nearest,
  near-miss expansion) and an updated empty-state test. Checked at 1440×900 in
  both themes; the real DB answers `brutalist web` with 0 full / 20 partial and
  `glitch` with nearest 3.

### N5 — Enrichment loop (MCP) — **Done**

- The sidecar owns `job`, `batch`, `run`, `hypothesis`, `conflict` and
  `correction` tables. One queued job per asset, 15-minute leases, and
  `lease_misses` is tracked separately from `attempts`, so a crash never burns a
  good asset. Startup seeds only assets that have never been scheduled.
- `fovica-mcp` is a hand-rolled stdio JSON-RPC shim (`initialize`, `tools/list`,
  `tools/call`) exposing exactly `fovica_next_batch`, `fovica_submit_result` and
  `fovica_fail_job`. It reads `runtime.json` on every call and returns
  `FOVICA_UNAVAILABLE` as a tool error when the desktop app is closed.
- A batch is up to six, homogeneous by kind, font first, oldest first, at most
  two per source key. The same session gets its open batch back instead of a
  second lease. Images cross as 768px JPEG q80, EXIF stripped, with a 1-based
  index burned into the top-left corner; no path appears in any tool result.
- Three gates run in order: structural, vocabulary, then fact conflict
  (`width_class`/`weight_class` beat `type_style`). One bad asset is rejected
  alone, gets one repair round, then `repair_exhausted`. Accepted hypotheses
  above 0.55 merge into `assets.facets_json` inside the dictionary cardinality;
  curated values keep their slots. `correction` is consulted at promotion.
- Tauri writes `runtime.json` only after the sidecar reports ready and deletes
  it on exit/restart; the Audit page polls a read-only status section (pending,
  leased, done, failed, runs, last batch, lease countdown).
- **Verified:** `sidecar/tests` 43 pass. Ten enrichment tests cover batch shape,
  duplicate leases, partial acceptance + repair, idempotent resubmit, lease
  expiry, conflict, correction memory, abstain, fail budget and a 20-asset run.
  Four MCP tests start the real app on a temp DB and drive the shim over stdio
  through 20 assets, a bad asset, an abstain and an unavailable sidecar.
  `cargo check`, `npm run build`, lint (warnings only) and Playwright 57/57 pass.
- **Manual debt:** the one-day live six-image spike still needs a real OpenCode
  model. Offline tests prove the wire shape (six text+image blocks, no
  `structuredContent`, no paths); they cannot prove the model keeps index order.


### N6 — Review corrections — **Done**

> **Changed 2026-12-23**, see `docs/audit/2026-12-23-tags-and-review.md`. The queue
> now lists every open claim (no 0.5 cut), and accepting adds the tag, naming the tag
> it swaps out of a full facet. Checking a reference (`assets.checked_at`) settles its
> older claims. `PATCH /assets/{id}` saves title, note and checked state, and
> `POST /review/restore` undoes a verdict exactly. The page is `Reviewer.tsx`.
> The notes below describe the first version.

- `fovica/review.py` derives four queues from existing rows: `uncertain`
  (pending claims under 0.5), `conflict` (a fact beat a `type_style` claim),
  `not_merged` (agent-accepted with `promoted=0`) and `failed`
  (`failed_permanent` jobs). No new table; `correction` is the durable memory.
  A user-accepted claim is terminal: its accepted correction excludes it from
  `not_merged` even though accepting does not promote the value.
- Reject sets the hypothesis rejected, restores a fact conflict to `fact`,
  removes the value from `assets.facets_json`, and writes
  `correction(rejected)`. Accept writes `correction(accepted)` and marks the
  claim accepted; on a conflict it removes the fact-mapped word, adds the chosen
  value inside cardinality, resolves the conflict to `hypothesis` and promotes.
- Edit supports both the closed vocabulary and free text, enforces cardinality,
  and writes matching corrections and hypothesis rows. Retry only accepts
  `failed_permanent`, resets attempts, repairs and lease misses, and requeues.
- Review endpoints (`/review/queue`, `/review/verdict`, `/review/edit`,
  `/review/retry`) sit behind the launch token; thumbnails stay URL-only.
- The review page shows section filters and counts, per-claim rows with facet,
  evidence and fact line, category batch actions, inline editing with a datalist
  plus free text, and keyboard A/R/E/T/Enter. AssetDetail's accept, reject and
  edit now call the same writes.
- **Verified:** `sidecar/tests` **51 pass**, including eight review tests
  (four-section derivation, accept correction and terminal lifecycle, reject +
  restart, API query change, no resurrection after a later run, conflict
  override, failed retry, closed/free-text/cardinality edit). Counts keep
  `actionable` exclusive of informational `not_merged` rows while `total`
  includes them. `npm run build`, lint (warnings only) and Playwright 57/57 pass,
  including the existing Approve accept flow.
- **Accept line met:** rejecting a field changes the next query; restart
  preserves it; re-running the agent does not resurrect it.

### N7 — Map acceptance pass — **Done**

- `FieldScene` now renders three semantic tiers from the same node: a dot below
  `0.4`, the 512px preview at `0.4–1.2`, and the same preview enlarged above
  `1.2`. Thumbnails load lazily into one texture cache; a failed or missing
  preview stays a dot. `setData` refreshes labels, facets and thumbnails from the
  asset list even when the layout key is unchanged, without resetting the camera
  or home coordinates.
- Edge budgets are wired to the tiers: `120` at the library, `24` from `1.2`,
  and `6` from `2`. Detail keeps only edges incident to the selection. Likeness
  edges are solid; shared-trait and group edges are dashed.
- Hovering an edge draws one Pixi tooltip with the pair, likeness or shared-trait
  reason, and the same sentence is mirrored into a hidden `aria-live` region.
  Clicking pins the explanation; clicking the pinned edge or empty space
  releases it. Explanations are computed client-side from shared facets, not the
  stubbed sidecar route.
- Every region gets a 3% radial wash. One 1px convex hull belongs to the query
  winner while a query is active, otherwise to the selected asset's region.
- The query lens runs `85` fixed ticks off the paint path and produces one target
  array; the renderer tweens to it. Clearing the query returns to the stored home
  coordinates exactly. The camera only re-centres when the winner is mostly
  off-screen, after a 300 ms delay.
- Hit testing uses a screen-space world grid (`128` px cells), edge samples every
  `24` steps, and an `8` px edge tolerance. No node or edge is a DOM element.
- **Verified:** four new Playwright tests cover tiers, all three budgets plus
  incidence, tooltip/live region/pin, and lens movement + hull priority + exact
  restore (max drift `1.8e-15`). `npm run build` passes, lint is warnings only,
  and Playwright is **61/61**.
- **Accept met:** the S5 line, with a test for each budget and the restore.

### N8 — Eval harness — **Done (proxy gate)**

- `evals/run.py` copies the real database, starts the sidecar against the copy,
  runs the 12 queries twice, runs `app/src/lib/query.ts` over the same rows and
  writes `evals/report.md`. The development library is never touched.
- `evals/labels.json` is the committed expectation table. Labels come from the
  corpus `demo_tags` and README coverage; `first_good_rank` reads the six
  evidence rows, and the `nothing` query is excluded from the mean because it
  has no labelled-good row.
- The gate exposed two drifts and both are fixed: seed rows stored every source
  as `local/corpus`, so four publications looked like one origin; and the
  sidecar's conjunction evidence stopped at three rows while the client sampled
  three per anchor. Both engines now recover the host from `sources[0].uri`
  (keeping an Internet Archive item id distinct), and the sidecar shows three
  samples per anchor, up to six.
- **Verified:** mean rank `1.00` over 11 ranked queries, state `12/12`, stable
  `12/12`, dead ends `0`, client parity `12/12`, layout digest unchanged.
  Sidecar tests `52/52`, Playwright `61/61`, build passes, lint warnings only.
- **Remaining:** the 12-task timed human pass is manual and still pending.
- **Accept met:** the proxy gate line; the human pass is the next measurement.

### N9 — First run and honesty — **Done**

- **First run:** `app/src/firstrun/FirstRun.tsx` renders in the search window and
  as the body of Library, Clusters and Audit when the library is empty. Three
  numbered steps: add references, enrich with the exact OpenCode V2 command
  (`opencode mcp add fovica --global -- fovica-mcp`, copy button), ask. The
  labelled anatomy marks grade, group/counts, evidence, refine chips and the
  runner-up.
- **No fake rows in a package:** `MapState` keeps the fixture behind
  `import.meta.env.DEV`; a packaged build with no library renders the first run.
  A dev-only `?empty=1` previews that state without removing the fixture.
  While the first assets response is in flight the panel says “Reading the local
  library…” rather than flashing an empty state.
- **Fixture is labelled:** a dev-only banner reads “Synthetic demo data · not
  your library”, so a tester never mistakes fixture rows for real files.
- **Empty states:** Library, Clusters and Audit have honest copy; Upload and
  Approve keep their existing empty states.
- **Verified:** production preview with no reachable library shows the first run,
  no mosaic and no fixture banner. Playwright adds first-run and fixture-banner
  tests; the suite is **64/64**.
- **Remaining:** the 12-task timed human pass from N8 is still manual.

### N10 — Cleanup and stability — **Done**

- **Done:** thumbnail `sqlite3.InterfaceError` fixed (one SQLite connection per
  thread); `probe.spec.ts` and `scratch reorder*.py` removed.
- Removed the ineffective `await import('./data/client')`; `fetchSimilar` is now
  a static import, so the build no longer reports `INEFFECTIVE_DYNAMIC_IMPORT`.
- Pixi is one strongly connected module graph: splitting renderer/scene manually
  is merged back by the bundler. The chunk limit is set to 650 kB with a comment,
  so the build is clean without pretending the vendor chunk was split.
- **Map appearance:** Settings now has a “Base edge brightness” slider (0.5×–3×,
  default 100%, reset) that scales the unlit base web and dashed edges only; the
  bluish selection/query signal is unchanged. The value persists through
  `fovica.settings.v1` and is clamped on read.
- **Verified:** build clean, lint warnings only, Playwright `64/64`, sidecar
  `52/52`, eval gate passes.
- **Accept met:** one clean test run; docs match the tree.

### Audit P0 — Runtime and baseline — **Done**

- **Runtime:** `audit/runtime.py` copies the real DB to `audit/.work/` and starts
  the real sidecar on `127.0.0.1:8765` with token `dev`; the dev library is only
  read for thumbnails. The app runs as a production build on `:4173`, not the
  Vite dev server.
- **CORS prep:** `create_app` now uses `cfg.cors_origins` (including `:4173`) and
  no longer sends credentials. The token is an `Authorization` header, and a
  credentialed wildcard origin is rejected by browsers. Tests 52/52.
- **Instrumentation:** `?audit=1` exposes the read-only scene handle from a
  production build. Without the flag a package has no global.
- **Harness:** `audit/runtime.py`, `app/playwright.audit.config.ts`,
  `app/audit/support.ts`, `app/audit/baseline.spec.ts`, and `npm run audit`.
  It records paints, the assets response, long tasks, rAF deltas, input latency,
  scene snapshots, console/network failures and screenshots.
- **Verified:** 5 runs at 1440×900 rendered exactly 120 nodes / 120 edges with no
  fixture banner and no errors. Startup: assets 368–446 ms, canvas 307–638 ms,
  FCP 884–936 ms, 120th node 601–1040 ms. Idle/orbit/zoom/query p95 4.3–8.4 ms.
  The renderer was an NVIDIA RTX 2060 SUPER via ANGLE D3D11, not SwiftShader.
- **Provisional signals:** one 104–229 ms hover frame per sweep in 5/5 runs with
  no long-task entry; selection paint 18–167 ms; the home field reads near-black
  at 1440×900. P2/P3 must confirm each before a fix.
- **Docs:** `docs/audit/plan.md`, `metrics.md`, `report.md`, `issues.md`.

### Audit P1 — Startup and load — **Done (one P1 issue: A-004)**

- **Harness:** added `app/audit/startup.spec.ts` (cold load, warm reload, CPU
  profile, bundle inventory) and a `--once` startup timer in `audit/runtime.py`.
- **App load:** cold FCP 848 ms, canvas 305 ms, assets 353 ms, 120th node 954 ms;
  warm reload FCP 328 ms, nodes 564 ms; first query 856 ms. All inside the
  proposed budgets.
- **Long tasks:** four cold-load tasks totalling 428 ms, attributed to app
  bootstrap (74 ms), Pixi module init (120 ms), scene packing (129 ms) and first
  Pixi render (105 ms). No application function exceeds 23 ms.
- **Bundle:** JS 1,157,928 B raw / 332,006 B gzip; CSS 109,497 B / 16,062 B;
  Pixi is 600 kB raw. 38 font faces load on the first screen. No bundle issue
  raised.
- **Sidecar:** cold start is 11.5–14.5 s because `fovica/ingest/__init__.py`
  eagerly imports the image pipeline and therefore `torch`/`transformers`.
  Recorded as **A-004 (P1)**; the fix slice is deferred until the report is
  approved.
- **Budget decision:** keep FCP ≤ 1.0 s, canvas ≤ 0.8 s, assets ≤ 1.0 s, 120
  nodes ≤ 2.5 s. Sidecar readiness is tracked separately.
- **Verified:** the production build reports no console, page or network errors;
  the renderer stays hardware ANGLE D3D11 on the RTX 2060 SUPER.

### Audit P2 — Map interaction — **Done (A-001/A-002/A-005: panel blur)**

- **Harness:** `app/audit/interaction.spec.ts` covers idle, orbit, zoom, hover,
  map-only select, full select, double-click focus, Fit, edge hover, edge pin,
  query and clear. It records frame stats, Event Timing, Long Animation Frames,
  worst-frame attribution and a CPU profile of hover and selection.
- **Map budget:** p95 4.3 ms in every map state (idle, orbit, zoom, hover,
  select, focus, Fit, edge hover, pin). Map-only selection paints in 5.0 ms.
- **Hover:** one to three 96–217 ms frames per sweep, with zero JS and no style
  or layout in the Long Animation Frame. Two-round diagnosis: baseline 204.1 ms;
  React hover callback stubbed 8.4 ms; panel `backdrop-filter: none` 8.4 ms;
  panel hidden 4.3 ms. The panel blur repaint is the cause (**A-001**).
- **Selection:** pointerup to next frame 18.6 ms, detail visible 34.1 ms, worst
  frame 45.9 ms; map half is 5 ms. The tail is the same blur repaint plus about
  16 ms of React commit (**A-002**).
- **Query:** first paint 117–133 ms; removing the blur leaves 62 ms once and
  38 ms warm. The rest is first-mount cost for the answer card (**A-005**).
- **Cleared:** orbit, zoom, Fit, focus, edge hover, edge pin and pointer latency
  are inside budget; no long task over 50 ms was recorded.
- **Evidence:** `audit/artifacts/2026-12-14_04-51-57/interaction-p2.json`, plus
  `2026-12-14_04-53-57/hover-diagnosis.json` and
  `2026-12-14_04-54-46/panel-diagnosis.json`.

### Audit P3 — Map clarity — **Done (A-003 P1: blank field)**

- **Harness:** `app/audit/clarity.spec.ts` captures the library (0.25), fitted
  region (1.03), region (0.9) and asset (2.2) tiers in dark, plus selection,
  query, base-edge 3×, a forced dot-fallback control and light mode. It writes
  `clarity-p3.json` and runs `audit/luminance.py` over the exposed map area
  (x 0.02–0.55, y 0.12–0.90).
- **Result:** the default field is blank at every thumbnail tier. Dark p99 is
  20.9/255, no pixel exceeds 63, and 59% of the map is under 8. Forcing
  `thumbReady` false (dot fallback) makes the same frame legible (p99 126.5).
  The 0.25 dot tier and the query web are legible.
- **Cause:** thumbnails resolve to Pixi's 1×1 `EMPTY` texture while
  `thumbReady` is true. The sidecar route has no file extension and returns
  `application/octet-stream`; Windows `mimetypes` has no `.webp` mapping and the
  previews are WebP. The panel's `<img>` sniffs the bytes and renders, so the
  mosaic hides it; the scene hides the dot fallback, so the node draws nothing.
- **Other verified:** light mode is the same blank field on near-white; base
  edge 3× raises dark p99 to 43.0 without touching the signal; query lights 19
  references and the answer card agrees; glow discipline holds at rest.
- **Shell:** choosing a theme leaves the menu open and its scrim swallows the
  next Menu click (**A-006**).
- **Deferred:** label and close-zoom thumbnail legibility cannot be judged until
  A-003 is fixed.
- **Evidence:** `audit/artifacts/2026-12-14_05-08-58/clarity-p3.json` and the
  tier screenshots.

### Audit P4 — Read surfaces — **Done (A-007 P1: fixture leak; A-008 P2: contrast)**

- **Harness:** `app/audit/read-surfaces.spec.ts` records a screenshot, frame
  trace, scroll reach, horizontal overflow, WCAG contrast and clipping for
  Search, the answer sheet (strong, nothing, two-anchor near-miss), detail from
  answer and Library, Library in both themes, Clusters, Upload, Approve, Audit
  and Settings. It also traces Tab order and closes detail with Escape.
- **Contrast method:** a run is graded only when it is on screen and on top; a
  five-point `elementFromPoint` test drops text under loaded thumbnails, the
  answer sheet or the viewport edge. This cut home from 137 measured runs to 17,
  removing all 122 false failures from clipped tile initials.
- **Real failures:** `--ink-3` at 10–12 px is 3.57–3.91:1 dark and 3.67–3.69:1
  light, so counts, evidence reasons, fact keys, helper text, audit keys, filter
  labels and thumb-less tile initials miss AA 4.5:1 (**A-008**). The 1.61 bar
  slash is decorative and `aria-hidden`.
- **Honesty:** evidence and tile labels match the sidecar exactly, but a real
  asset claims `Synthetic fixture`, `vision-agent (fixture)`,
  `assoc-prompt v0.4` and “Values are invented for the fixture” (**A-007**, P1).
- **Near misses:** `font sans` yields 12 references and three real near misses,
  but the reasons leak raw slugs (`serif_didone`, `sans_humanist`, `display`)
  and `actual` is always `"no value"`. The sidecar calls the module-level
  `make_near_misses`, not the class method that resolves labels (**A-009**).
- **Focus:** detail opens on `.asset-close`; Escape leaves focus on `BODY` from
  both entry points (**A-010**).
- **Modes:** Settings has eight sections and zero contrast controls although
  `highContrast` and its tokens exist (**A-011**); theme remains Menu-only
  (**A-006**).
- **Structure:** Library scrolls 0 → 7688 px (its maximum); no body scroll or
  panel horizontal overflow; tile ellipsis is the only intentional clipping and
  the full name is in `title`/`aria-label`; zoom controls clip 7 px.
- **Frames:** steady surfaces hold p95 4.3 ms; transitions repeat the P2 tails
  (answer 133 ms, detail 104 ms, Library 121 ms), already owned by
  A-001/A-002/A-005.
- **Evidence:** `audit/artifacts/2026-12-14_05-25-00/read-surfaces-p4.json`,
  `surfaces.json` and `screenshots/read-surfaces/`.

### Audit P5 — Viewport and mode matrix — **Done (A-012/A-013/A-016 P2; A-014/A-015 P3)**

- **Harness:** `app/audit/matrix.spec.ts` runs nine window shapes × dark, light
  and high contrast, captures 99 screenshots and records theme, clipping,
  document overflow, panel bounds, answer overflow, corner-preview reach, input
  gating and reduced-motion behaviour. `FOVICA_AUDIT_MATRIX_VIEWPORTS` and
  `FOVICA_AUDIT_MATRIX_MODES` subset it while iterating.
- **Answer overflow:** the card is content-sized at 517 px, so the dock hides
  the runner-up receipt at 1024×768 (24 px), 1280×720 (46 px) and 900×700
  (59 px), and at 1366×600 also hides one evidence row and all three refine
  chips (127 px). Five larger shapes pass (**A-012**).
- **Input gate:** while `startViewTransition` is pending or playing, Chromium
  retargets clicks to `<html>`. On a visible Library page the first landed click
  arrives 653–898 ms after the page appears, with 2–3 clicks lost, at all nine
  shapes; transitions run 523–592 ms (**A-013**).
- **Reduced motion:** honoured on a fresh install (`data-reduced-motion`,
  scene flag, 0 animations over 50 ms), then ignored once settings are saved,
  because the derived default is persisted as a choice (**A-014**).
- **First run:** at 1440×900 the empty corner preview covers step 03 and its
  “Go to search” button; the page scrolls 638 px to clear it (**A-015**).
- **Held:** theme and contrast applied in 27/27 combinations, panel inside the
  viewport, no document scroll or horizontal overflow, no clipped text or
  control outside the answer sheet, Library reaches its end with 0 controls
  under the preview, and all 120 marks stay distinct at every shape (nearest
  pair 15.0–32.9 px; field covers 7.3–24.4% of the map box).
- **Evidence:** `audit/artifacts/2026-12-14_06-12-07/matrix-p5.json`,
  `console.json` and `screenshots/matrix/` (99 images).

### Audit P6 — Memory and long session — **Done (no leak)**

- **Harness:** `app/audit/memory.spec.ts` runs ten laps (query → evidence detail
  → orbit and zoom → Library swap → tile detail → back), then a 45 s idle
  window. Heap is read after a forced GC via CDP; DOM nodes, Pixi managed
  textures and scene nodes are recorded with each reading.
- **Result:** heap 10.8 MB baseline → 13.3 MB at lap 5 → 13.6 MB at lap 10 →
  13.6 MB after idle. The 2.9 MB is first-use allocation for the answer, detail
  and Library surfaces; from the warmed session growth is 2.6% and the idle
  window adds 3 KB.
- **Stable:** DOM 553, managed textures 13, 120 scene nodes, 120 edges, 120
  thumbnails ready and p95/p99 4.3 ms at every checkpoint; 10/10 laps opened both
  details; 0 console, page or HTTP errors.
- **Evidence:** `audit/artifacts/2026-12-14_06-22-07/memory-p6.json`,
  `console.json` and `screenshots/memory/`.

---

## 6. Post-audit polish (2026-12-15)

- **Dark theme lifted.** `--bg` `#070708` → `#101014`, `--surface` → `#16161b`,
  `--surface-2` → `#1e1e25`; `--ink-3` raised to `#8b8997` so tertiary text still
  clears 4.5:1 on the brighter surfaces, and the signal nudged to `#8466ff` so
  accent text does too. Light theme is unchanged.
- **Field base lifted.** The scene ground follows `--bg`; base edge alpha is up
  about 45%, dashed edges 0.16 → 0.2 in dark, and the dot tint/alpha is raised.
  Home-field mean luminance went 10.19 → 19.48, p99 127 → 149.
- **R3–R5 fixed.** Selected Settings cards use `--ink-2` for descriptions; the
  contrast harness skips `aria-hidden` decoration; the detail zoom row fits its
  chip (30/30 instead of 30/37).
- **R2 settled.** Edge tooltips are a zoom-in affordance; `interaction.spec.ts`
  now zooms until an edge is reachable instead of assuming one at fit.
- **R1 open.** Headed on the RTX 2060 (ANGLE D3D11) the long frame is
  intermittent rather than consistent: across three runs the hover longest was
  12.6, 120.8 and 204.2 ms, query 25–63 ms, clear 13–133 ms, select 33–54 ms.
  p95 stays at 4.3 ms every time. Render-only in LoAF, so the remaining work is
  GPU-side attribution, not a React change.
- **Verified:** `read-surfaces.spec.ts` and `clarity.spec.ts` pass headed; 14/14
  contrast surfaces report 0 failing rows.

---

## 7. Camera flexibility (2026-12-16)

Plan and decisions: `docs/camera-flexibility-plan.md`.

- **Pan exists now.** The scene moved from a world-space camera offset to a
  view-space pan applied after yaw/pitch. Middle drag, right drag and
  Space + left drag all pan; a pan release never selects. Pan stops at the
  cloud's own rotated extent (plus 8 units), so the farthest node can be
  brought to the middle of the frame and the map can never be lost.
- **Wheel zoom anchors on the pointer.** Hovering a node and rolling the wheel
  keeps that node still (measured drift 1.8–2.5 px across a 2.4× zoom) instead of
  pushing it out from the centre.
- **Tilt range ±72°** (was ±40°), one `PITCH_LIMIT` instead of three literals.
  Shift + wheel still tilts; the extreme reads as an over/under view without
  collapsing edge-on.
- **Orbit turns around the selection.** With a node selected and on screen, a
  drag holds that node's screen point (drift 1.6–1.9 px across a 0.54 rad turn),
  so a reference can be inspected from any side. No selection, or a selection
  panned off screen, orbits the view centre as before.
- **Fit** restores yaw, pitch, pan and zoom; the HUD hint now names the pan.
- **Tests:** new `app/audit/camera.spec.ts` drives the real gestures and asserts
  fit defaults, pan (both bindings, no accidental selection), the clamps,
  pointer-anchored zoom, ±1.25 rad pitch stops, pivot-orbit hold and Fit home.
  Passes headed on the RTX 2060. `clarity.spec.ts` and `interaction.spec.ts`
  still pass.

---

## 7.1 500-node proof — decision 6 met (2026-12-18)

Full report: `docs/audit/2026-12-18-500-node/README.md`.

- **Synthetic library.** `audit/synthetic.py` copies the live DB to the ignored
  `audit/.work/` and adds 440 clones round-robin from the 60 base assets with
  jittered int8 embeddings, keeping regions, facts, sources and real thumbnail
  paths. Live DB and library untouched. Sidecar served the 500-node copy on
  8765; production preview on 4173.
- **Layout v3 (`sidecar/fovica/layout.py`).** One FCC lattice ball per region,
  deterministic rotation + 1.5% jitter, ring order minimising max adjacent
  radius sum, radius 0.9× that sum, depth ±R/√2 in a view-aligned octahedron,
  app-matching normalisation. Synthetic layout: 36.9 ms, 500 rows, version 3.
- **Scene (`app/src/field/scene.ts`).** Greedy edge selection within 120/24/6
  budgets with proportional region quotas and degree caps (3/2); region-tier
  edges filter to the exposed map and reselect on camera settle. Labels stack
  label/subtitle with a 3 px gap and score candidate placements by node-dot then
  hit-disc hits, staying inside the exposed map. View-plane guard tuned
  (`VIEW_GAP=12`, `VIEW_PASSES=280`, `VIEW_PUSH_EPSILON=0.1`,
  `RELAX_PASSES=160`).
- **Scale gate passed** (`audit/artifacts/2026-12-18_01-26-13/scale-500.json`):
  500 placed, 500 distinct marks, nearest pair 12.9 px, 0 pairs <8/<10 px, 3D
  min gap 31.18 with 0 pairs <30, purity 0.986, centroid 0.992, occupancy 0.51;
  120 edges touching 240 nodes, max degree 1, same-region share 1.0, all six
  regions; dense label 0 dot hits / 1 hit disc; region tier 470/470 previews
  ready and 24 edges; detail 6 edges; query lights 69; startup 500 nodes at
  882.1 ms; 0 errors.
- **Baseline passed** (`audit/artifacts/2026-12-18_01-25-59/run.json`): 500
  nodes at 952.8 ms, FCP 892 ms, p95 4.3 ms idle and 8.3–8.4 ms across
  orbit/zoom/hover/select/query, 0 errors. Orbit projections still collapse
  56–101 pairs under 8 px while 3D separation holds; those are inherent.
- **Other suites at 500:** camera, clarity, interaction, startup, read-surfaces
  and memory all pass (memory: warm heap -3.4%, DOM/texture drift 0, 500
  previews steady, 0 failures). Matrix completes with 0 errors and records its
  seven pre-existing layout findings (narrow Settings controls under preview;
  1366×600 answer sheet 63 px past dock).
- **Harness fix:** `memory.spec.ts` now checks warmed `thumbReady` from lap 5
  instead of the baseline fit reading (which is 0 because previews load on
  demand).
- **Next:** the first live harvest appended 73 queue links (Awwwards 30,
  Httpster 23, Recent 20; SiteInspire skipped on 429) and all 72 capturable
  targets were captured (Awwwards 30, Httpster 22, Recent 20); one Httpster
  target failed on unreadable robots (`patrickmason.studio`). The harvester
  then gained `extra_listing_urls` (same-host validation, per-page robots and
  throttle, global dedupe and `max_links` cap); Httpster reads pages 1–3 and
  appended 27 more links. Queue is 100 (Awwwards 30, Httpster 50, Recent 20);
  a second capture run added 22 assets, leaving 6 failed (5 unreadable
  robots/DNS/TLS, 1 decompression-bomb guard), then marked skipped with
  reasons. Hoverstat.es was added as a fifth reviewed collector (no terms page,
  robots 404, cards selectors verified 2026-12-18) and harvested 49 new links;
  capture added 48 assets plus 1 duplicate (`wip.llc` redirected to Oliver Du
  Puy), 0 failures. Long-running sourcing then raised Hoverstat's cap to its 72
  static cards (+22 links) and added Best Website Gallery (page 1, 35 links),
  reaching the 250 checkpoint: a 48-target capture run (0 duplicates, 0
  failures) brought the live DB to **250 assets, all embedded**, with 191
  harvest rows (Hoverstat 62, Httpster 44, Best Website 35, Awwwards 30, Recent
  20). Queue is 206; `queue-state.json` marks 191 captured, 6 skipped and 9
  pending (Hoverstat). SiteInspire was still 429 on a cautious probe and its
  rules plus Httpster's still need a DOM check before a bulk run; N8 human
  pass, sidecar packaging/freeze, six-image OpenCode spike and R1 GPU-side
  attribution remain open.

---

## 7.2 Real-250 pass — S0–S2 measured (2026-12-18)

Full report: `docs/audit/2026-12-18-real-250-pass/README.md`. Plan:
`docs/audit/2026-12-18-real-250-pass/plan.md`. Measurement only: no app or DB
fixes, no commit.

- **S0 backup:** `sourcing/backups/20261218-025911/` — integrity ok, 250 assets,
  250 embedded, 251 sources, 694 library files, 242,709,234 bytes. Sidecar
  suite 121 passed; `tsc -b`/`build` pass; lint warnings only; audit runtime
  ready in 1.36–1.61 s.
- **Real library shape:** 40 font, 20 web, 190 `website_screenshot`; 190
  captures have empty facets and sit in one `Library` region; six curated
  regions hold the other 60. `region_defs` still sums to 60 and has no
  `Library` entry. 251 sources / 191 harvest rows; 8,367 facts; 0 missing
  thumbnails; 0 duplicate canonical captures; 250 queued jobs (202 live).
- **Eval gate FAILED:** mean `first_good_rank` 54.45 (n=11), state 5/12,
  stable 12/12, dead ends 0, parity 12/12; `dithering`/`red`/`halftone`/
  `editorial spreads`/`editorial`/`didone`/`didone editorial` fail.
- **Real-250 scale gate FAILED:** 250 placed but only **168 distinct marks**;
  nearest pair 6.66 px, 124 pairs under 8 px, occupancy 0.27 (190-node Library
  lobe). 3D separation holds (39.3 min gap, 0 pairs under 30). Edges pass (120
  visible, all 7 regions, max degree 3). Synthetic-500 gate remains default and
  must be re-run if layout/scene changes.
- **Startup/interaction:** cold FCP 164 ms, canvas 239.8 ms, 250 nodes
  586.8 ms; warm FCP 100 ms, nodes 440.6 ms; 0 console/page/HTTP errors in all
  runs. Baseline select p95 41.7 / longest 54.3 (budget miss); interaction zoom
  p95 25.0 / 25 dropped16; idle longest 650 ms (LoAF no scripts). R1 GPU trace
  attributes long query/clear frames (137.5/133.3 ms; GPU finish-paint
  118.5–124 ms) and initial 900 ms settle to GPU paint/compositor, not React.
- **Passing surfaces:** clarity (home p99 155.7 dark / 243.1 light), read
  surfaces (0 contrast failures on 14 surfaces, focus returns, honesty clean,
  no overflow), memory (warm heap 0%, DOM 1073, texture drift 0, 10/10 laps),
  camera. Matrix 9×3 completed 0 errors; its 7 failures are stale harness
  assertions (Settings sidebar and `.ans-body` do scroll; verified
  independently).
- **Other findings:** first embedding query blocks **14.5 s** sidecar / **16.6 s**
  UI on a fresh runtime, warm 40–482 ms; Clusters click queries `Library` but
  stays on Clusters with stale status; captured detail hides robots/terms/
  viewport/pages/canonical/listing metadata, misstates rights as "Not recorded",
  shows font-only copy ("Specimen sheet / Regular") and no browser frame; six
  suspicious captures (3 Vercel checkpoints, 1 Framer not-found, 1 404 page,
  1 false positive); Library folds 190 captures under "Links"; tiles clip 4 px.
- **Open decision:** if 190 captured sites stay unclassified, choose (a)
  derive deterministic facets/regions from measured facts now or (b) keep
  classification enrichment-only and make "not analyzed yet" explicit.

---

## 8. Recommended order

```
N1  desktop runtime
 ├─ N2  library + dedupe
 │   └─ N3  facts
 │       └─ N5  enrichment
 │           └─ N6  review
 ├─ N4  answer card          (done on the fixture)
 └─ N7  map acceptance       (done)
        N8  eval             (proxy gate done; human pass pending)
        N9  first run        (done)
        N10 cleanup          (done)
        audit P0             (done)
         └─ audit P1         (done; A-004 deferred)
             └─ audit P2     (done; A-001/A-002/A-005 defer fixes)
                 └─ audit P3 (done; A-003 P1, A-006)
                     └─ audit P4 (done; A-007 P1, A-008 P2)
                         └─ audit P5 (done; A-012/A-013 P2, A-014/A-015)
                             └─ audit P6 (done; no leak)
                                 └─ audit fixes (landed in 15cde05)
                                     └─ re-validation (docs/audit/2026-12-15-revalidation)
                                         └─ sourcing plumbing (Phase 0, built)
                                             └─ 500-node proof (2026-12-18, met)
                                                 └─ harvest → capture 250 (done)
                                                     └─ real-250 S0–S2 (done, findings open)
                                                         └─ next: approve findings → S3 fixes → S4 re-run
```

N4 is the highest visible value and does not depend on the sidecar work, so run
it in parallel with N1–N3. N8 is the gate that proves the product promise;
nothing after it should be treated as done before it passes.

---

## 9. Working-tree notes

- N1–N6 are committed: `38c8ea9` (N1–N3), `7510f33` (N4), `30f9093` (N5) and
  `90e1c7b` (N6). The follow-up review/map fix makes user-accepted claims
  terminal and wires the S5 120/24/6 edge budgets to the zoom tiers.
- N7 (the full map acceptance pass) is committed as `4b590fa`.
- N8 (the eval harness) is committed as `059a7a9`: `evals/run.py`,
  `evals/client_query.ts`, `evals/labels.json`, `evals/README.md`,
  `evals/report.md`, the source-origin and conjunction-evidence fixes in
  `sidecar/fovica/cluster/engine.py` and `app/src/lib/query.ts`, the regression
  test in `sidecar/tests/test_cluster.py`, and `tsx` as an `app` devDependency.
- N9 (first run and honesty), N10 (cleanup) and the Settings edge-brightness
  slider are committed as `c62b5ec` (“Complete first run and cleanup, add edge
  brightness setting”).
- The audit P0 work is in the working tree and not committed: `audit/runtime.py`,
  the audit Playwright config and harness under `app/audit/`, the CORS origin
  fix, the `?audit=1` scene handle, and `docs/audit/`.
- The research and design files under `.claude/`, `DESIGN.md`, `PRODUCT.md`,
  `docs/field-*.md`, `docs/redesign-proposal.md`, `docs/slice-3-plan.md`,
  `docs/ui-audit/`, `reports/`, `research_notes/` and `skills-lock.json` are
  still untracked from earlier passes.
- **Corpus trimmed to web references, 2026-12-16.** 40 public-domain artworks
  and 20 scanned PDF pages left both the live library and `corpus/`; 60 assets
  remain (40 font, 20 web). The live DB was backed up first
  (`%APPDATA%\com.fovica.app\fovica.db.bak-20261215-190624`) and the removed
  originals/thumbnails plus corpus binaries sit in
  `%TEMP%\fovica-removed-20261215-190624`. The only embedded assets had been
  those images, so all 60 remaining assets were re-embedded with CLIP
  (`60/60`, 0 failures); `/edges` now returns 134 likeness edges and the query
  engine still answers. `corpus/build.py` no longer has image/PDF stages,
  `sources.json` lost those source rows, and `corpus/verify.py` checks 60 rows
  and the wide-grotesque × website-hero pair. Sidecar tests: 63 pass.
- **URL sourcing plumbing, 2026-12-16.** Migration 0007 adds rights, a capture
  version hash, supersede/retire columns and a `capture_meta` JSON block to
  `assets`, plus platform/listing/credit/award columns to `asset_sources`. URL
  ingest now normalises the URL (tracking stripped, host lowercased, default
  port dropped), consults `robots.txt` per origin with an injectable fetcher,
  merges canonical/redirected duplicates, inserts one source row per listing,
  requires a CLIP embedding, and re-captures into a new row that supersedes the
  old one. Superseded and retired rows are hidden from `/assets`, `/query`,
  `/edges`, `/similar`, layout and the enrichment queue. `POST /ingest/urls`
  accepts `{targets: [...]}` and still accepts the app's legacy `{paths: [...]}`.
  The live DB was migrated in place (60 rows, all `open-licence`).
  `sidecar/tests/test_sourcing.py` covers the gate, dedupe, provenance,
  supersede, embedding refusal and the per-host throttle; `test_harvest.py`
  covers the allowlist gate, link extraction, queue/state, the capture bridge
  and the backup. The sidecar suite was 109 tests then. A live smoke capture of
  `https://example.com` into a throwaway DB exercised the real path
  (robots → Playwright → canonical → CLIP) and stored one embedded asset; a
  repeat imported as a duplicate. `robots.py` and the sourcing scripts share
  `fovica/http.py`, which uses `certifi`'s CA bundle when available, because
  this Windows Python cannot verify HTTPS without it.

  Phase 0 items 3–6 are built. `ingest/throttle.py` spaces per-host requests
  (`Crawl-delay` wins, 2 s default) and `ingest_urls` waits before each
  capture. `sourcing/` holds `harvest.py` (allowlist-gated, links only),
  `capture.py` (posts grouped targets and records `captured|failed|skipped`
  per queue row), `backup.py`, `queue.jsonl`, `queue-state.json`,
  `allowlist.json` and `README.md`. Every allowlist collector shipped disabled
  with `terms_checked_at: null` until the 2026-12-17 terms review; enabling one
  needs a terms review plus link rules. The pre-bulk
  backup is `sourcing/backups/20261216-033552` (60 assets, 60 embedded, 120
  library files, integrity ok).
- **500-node proof, 2026-12-18.** Synthetic 500-node library, sidecar layout v3
  and the scene edge/label/view-plane changes pass the scale and baseline gates
  (`docs/audit/2026-12-18-500-node/README.md`, §7.1). All other audit specs
  except the non-gating matrix findings are green at 500. Terms review
  2026-12-17 enabled Awwwards, Best Website Gallery, Hoverstat, Recent,
  SiteInspire and Httpster in `sourcing/allowlist.json`; CSSDA and FWA are
  manual-only. Awwwards, Recent, Hoverstat and Best Website Gallery selectors
  were verified against the live DOM on 2026-12-18. `robots.py` now uses a
  custom matcher so query rules, `*` wildcards and `$` anchors work (Awwwards
  `/websites/` allowed, `/websites/?page=2` blocked); `harvest.py` gained
  `detail` mode for Recent and `extra_listing_urls` pagination. Sidecar tests
  121 pass. First live harvest (2026-12-18) appended
  73 links (Awwwards 30, Httpster 23, Recent 20; SiteInspire skipped, listing
  429) into `sourcing/queue.jsonl`. A fresh pre-capture backup
  (`sourcing/backups/20261218-020346`, 60 assets, integrity ok) preceded the
  capture run: 72 targets captured (Awwwards 30, Httpster 22, Recent 20), 1
  failed on unreadable robots (`patrickmason.studio`), 0 duplicates. A second
  harvest with Httpster pages 1–3 appended 27 links (queue 100: Awwwards 30,
  Httpster 50, Recent 20) after backup `sourcing/backups/20261218-022529` (132
  assets, integrity ok). The second capture run added 22 targets (0 duplicates)
  and left 6 failed (5 unreadable robots/DNS/TLS, 1 decompression-bomb guard);
  those 6 were marked skipped with reasons. A Hoverstat harvest added 49 new
  links (queue 149: Awwwards 30, Httpster 50, Recent 20, Hoverstat 49) after
  backup `sourcing/backups/20261218-023549` (154 assets, integrity ok); capture
  added 48 assets plus 1 duplicate (`wip.llc` redirected to Oliver Du Puy),
  0 failures. Hoverstat's cap then rose to its 72 static cards (+22 links) and
  Best Website Gallery was added (page 1, 35 links, terms/robots reviewed,
  selectors DOM-verified 2026-12-18) after backup
  `sourcing/backups/20261218-024552` (202 assets, integrity ok). A 48-target
  capture run (0 duplicates, 0 failures) reached **250 assets / 250 embedded**
  with 191 third-party-site harvest rows (Hoverstat 62, Httpster 44, Best
  Website 35, Awwwards 30, Recent 20). Queue is 206 (Awwwards 30, Httpster 50,
  Recent 20, Hoverstat 71, Best Website 35); `queue-state.json` marks 191
  captured, 6 skipped and 9 pending (Hoverstat). SiteInspire was still 429 on a
  cautious probe. Sidecar stopped afterwards; working tree is uncommitted.
- The Playwright project uses system Edge (`channel: 'msedge'`) and expects a
  Vite server on `http://localhost:5173`.
- The sidecar expects `--db`, `--library` and optionally `--corpus`; with
  `--port 0` it prints `{"status":"ready","host":…,"port":…}` before serving.
