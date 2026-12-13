# Fovica — Phase 0 Build Plan

**Status:** Phase 0 in build. S0–S2, S4–S7 and S9 are partial; S3 is done in the
working tree (live six-image spike still pending) and S8 is not started. The
verified working-tree state and the next slice plan are in
[current-state.md](current-state.md). · **Date:** 2026-11-15 (status updated 2026-12-11)
**Gate:** on 12 labeled queries, map + inspector beats a good filtered grid on time-to-first-useful-reference — and never dead-ends.

---

## 1. Stack

| Layer | Choice | Why |
|---|---|---|
| Shell | Tauri 2 (Rust) | Real desktop app, small binary, no Electron weight |
| UI | React + Vite + TypeScript | Fast iteration, one language for the whole front end |
| Map | Canvas 2D + `d3-force` | 120 nodes at 60fps; DOM/SVG nodes go soft and stop scaling |
| Camera | One canvas transform (`d3-zoom`) | Pan and zoom never trigger a relayout |
| Sidecar | Python 3.12 + FastAPI | fontTools, pypdfium2, Pillow, numpy all live here |
| DB | SQLite (stdlib `sqlite3`, WAL) | Single file, trivially backed up |
| Vectors | numpy, brute force | 120 assets; sqlite-vec is a Phase 1 concern |
| Enrichment | OpenCode over a stdio MCP shim | No model shipped, no key stored, no config edits on restart |

Tauri spawns the sidecar with `Command::new_sidecar`, passes a random port and token on argv, and kills it on exit. Python is bundled with PyInstaller `--onedir` at packaging time; during development it runs from `.venv`.

---

## 2. Repository layout

```
fovica/
  app/                    React + Vite
    src/
      map/                canvas renderer, force sim, camera, semantic zoom
      routes/             Inbox, Explore, Review, AssetDetail
      components/         ClusterCard, EvidenceGrid, StateBanner, FacetChips, Inspector
      lib/                api client, query state
  shell/
    src-tauri/            Tauri config, sidecar spawn, window
  sidecar/
    fovica/
      api/                FastAPI routes
      mcp/                MCP server, 3 tools, lease logic
      ingest/             image.py, font.py, pdf.py, url.py
      facts/              deterministic extractors
      cluster/            query_parse.py, vectorize.py, agglomerate.py, score.py
      db/                 schema.sql, migrations/, repo.py
    tests/
  schema/
    facet-dictionary.json
    enrichment.schema.json
  corpus/
    manifest.jsonl
    files/                gitignored
  evals/
    queries.json
    labels.json
    run.py
  docs/                   this plan, brief, agent spec
```

---

## 3. Database (Phase 0)

Deliberately smaller than the §8 model. No `entity`, no `relationship`, no `region` table — clusters are computed, not stored, except for a cache.

```sql
source(id, type, uri, host, collection_path, captured_at, license, metadata_json)

asset(id, source_id, kind, sha256, path, mime, width, height,
      status, created_at)
  -- kind: image | font_specimen | pdf_page | website_screenshot
  -- status: new | enriched | enriched_abstain | failed

fact(asset_id, facet, value, unit, extractor, created_at)
  -- written only by deterministic extractors; PRIMARY KEY (asset_id, facet)

hypothesis(id, asset_id, facet, value, confidence, evidence,
           run_id, status, created_at)
  -- status: pending | promoted | rejected | stale

run(id, job_id, asset_id, model, agent, prompt_version, schema_version,
    facet_dict_version, raw_json, status, latency_ms, created_at)

batch(id, session_id, status, lease_expires_at, created_at)

job(id, batch_id, asset_id, priority, status, attempts, lease_misses,
    lease_until, last_error, created_at, updated_at)
  -- lease expiry increments lease_misses, never attempts

vector(asset_id, model, dim, blob)

layout(asset_id, x, y, seed, iterations, computed_at)
  -- persisted home position; the sim resumes here on launch

correction(asset_id, facet, value, verdict, created_at)

conflict(asset_id, facet, fact_value, hypothesis_value, resolved)

cluster_cache(query_hash, payload_json, created_at)
```

Indices: `job(status, priority, created_at)`, `hypothesis(asset_id, status)`, `fact(facet, value)`, `asset(sha256)` unique.

**Actual schema (2026-12-09):** `assets`, `asset_sources`, `layout_rows`,
`edges`, `edge_traits`, `facet_defs`, `facet_values`, `region_defs`,
`review_items`, `captures`, `app_settings`, `asset_text`, `cluster_cache`.
Missing: `fact`, `hypothesis`, `run`, `batch`, `job`, `correction`, `conflict`,
and `assets.sha256`. Dedupe therefore cannot work as specified yet.

---

## 4. Slices

Each ends in something visible, with an acceptance line that isn't "it compiles."

### S0 — Corpus and dictionary *(gates S4; runs in parallel)*

**Status (2026-12-09):** Partial — 120 manifest rows and dictionary v2 exist;
the 20-asset gold set and hand-answer check are missing.

- Assemble 120 assets: 40 images, 40 font specimens, 20 PDF pages, 20 URL captures.
- Open licences only: CC0, CC BY, CC BY-SA, public domain, SIL OFL. One manifest row per asset: `id, path, kind, source_url, creator, license, collected_at, notes`.
- Pick so all three demo pairs are co-showable: Didone × editorial (the shipped pair), halftone × poster, wide grotesque × website hero.
- Write `schema/facet-dictionary.json` v1: the closed values, aliases, definitions, parent terms.
- Hand-label 20 assets as gold for checking the agent.

**Accept:** 120 files, 120 manifest rows, Didone × editorial co-visible in ≥4 assets from ≥3 origins, every one of the 12 eval queries answerable by hand.

**Risk:** this is the least technical slice and the most likely to slip. If a demo pair can't be co-shown from open assets, the pair changes — not the rule.

### S1 — Library spine

**Status (2026-12-09):** Partial — API, SQLite and the Tauri shell exist; the app
cannot spawn the sidecar, the port is fixed at 8765, and SHA dedupe is not wired.

Tauri window, React shell, FastAPI sidecar on a random loopback port, SQLite with WAL.

- Import by file picker, drag-drop, clipboard paste.
- SHA-256 on ingest; identical hash collapses to one asset row with multiple sources.
- Copy originals into `library/<aa>/<sha256>.<ext>`.
- List view: thumbnail, kind, source host, status.

**Accept:** import 40 files, restart the app, everything persists; importing the same file twice yields one row and two sources.

### S2 — Deterministic facts

**Status (2026-12-09):** Partial — fonts and PDFs are extracted; facts are not
persisted; image palette/perceptual hash and URL screenshots are missing.

- **Fonts:** `fontTools` → family, subfamily, `OS/2.usWeightClass`, `usWidthClass`, `fsType`, `fvar` axes, glyph count. Render a specimen with Pillow (alphabet, numerals, paragraph at three sizes) and store it as a `font_specimen` asset.
- **PDFs:** `pypdfium2` at 150 DPI, one asset per page, cap 50; `pypdf` for text; page geometry.
- **Images:** dimensions, aspect, dominant palette by k-means in LAB (k=5), perceptual hash for near-dupes.
- **URLs:** Playwright at 1440×900, viewport + first 3 screens, title/meta/OG/canonical, blocked private and loopback IPs, no cookies.

**Accept:** family and width correct on all 40 font specimens by spot-check; zero inferred families anywhere; a blocked private URL fails loudly rather than silently.

### S3 — MCP enrichment loop

**Status (2026-12-11):** Done (committed in `30f9093`). The job/batch/
run/hypothesis/conflict/correction tables, the hand-rolled stdio shim with three
tools, leases, the three gates, partial acceptance + repair-once and hypothesis
promotion all exist and are covered by offline tests. **Debt:** the live
six-image OpenCode spike has not been run; the offline tests prove the wire
shape (six text+image blocks, no `structuredContent`, no paths) but not that a
real model keeps the burned-in index order.

**Spike first, one day.** A minimal stdio MCP server returns one text block plus six inline images; a scratch OpenCode agent with `codemode: false` must describe all six and their burned-in indices correctly. If six do not survive, fall back to three, then to a 3×2 contact sheet. Nothing else in this slice is built until it passes.

Then, per the runtime agent spec: stdio shim, three tools, 15-minute leases with `lease_misses` separate from `attempts`, structural + vocabulary + conflict gates, per-asset rejection, hypothesis promotion, repair-once, declared provenance.

**Accept:** agent processes 20 assets end to end; killing the agent mid-batch leaves no stuck leases after expiry; re-running a completed batch changes no rows; one invalid value rejects that asset only and records `vocabulary_violation`; no filesystem path appears in any tool result.

### S4 — Cluster engine

**Status (2026-12-09):** Partial — the Python and TS engines implement the five
grades and the never-empty chain; there is no 12-query run, the local engine
uses mock regions, and the UI does not show the resulting card.

**Query parse.** Lexicon + alias match against the facet dictionary fills slots. Four slot kinds:

| Slot | Example | Handling |
|---|---|---|
| facet value | `wide font` → `type_style=extended` | exact or alias match |
| format + composition | `website heroes` → `format=website` + `composition=hero` | two slots, one candidate each |
| colour | `red` → `hue=red`, then palette proximity in LAB | vocabulary match first, distance second |
| free text | anything left | TF-IDF match against `summary` |

Parent terms expand through `query_expansions` in the dictionary — `serif` → the three serif classes, `cover` → the three cover formats, `warm` → four hues.

**Candidate set.** Assets matching *any* slot, scored by slot coverage. Soft, never a hard AND — that is where dead ends come from.

**Cluster.** Vectorise `summary` + fact text with a `Vectorizer` interface (Phase 0 implementation: TF-IDF, cosine). Average-linkage agglomerative on the candidate set. Take the three tightest clusters with size ≥2 and cut the rest.

**Score.** Weighted geometric mean, weights `support .15, strength .25, cohesion .20, specificity .20, evidence .10, distinctiveness .10`. Component definitions as §17 of the decision log. Cohesion uses a **provisional floor of 0.35 cosine** — uncalibrated, recorded as debt, revisited when the real vectoriser lands.

**Conjunction (one pair only).** For `Didone × editorial` — `type_class=serif_didone` × `format=editorial_page` — build three candidate sets: A, B, A∩B. Score all three, take the max. The card names what it beat. If A∩B has fewer than 2 assets, the state is **thin conjunction** and the card shows A and B separately with "no single reference shows both."

**Never-empty chain.** Top cluster (strong/emerging/thin) → if no cluster of size ≥2, best single asset plus its 3 nearest as a thin card → if nothing matches, nearest facet values by summed confidence + capture action.

**Accept:** 12/12 queries return a card; synthetic-vector unit tests cover all five states; a query with no lexical or facet match returns "nothing yet" rather than an exception.

### S5 — Map surface

**Status (2026-12-13):** Done for the fixture — the 3D field, camera, packing,
selected-only glow, semantic-zoom tiers, per-tier edge budgets, dashed trait
edges, edge explanation, 3% region wash, hull ownership and exact home restore
all run in the scene. Thumbnails reuse the 512px preview at every close tier;
no full-resolution original is on the paint path.

The primary surface. One canvas, one camera transform, one force model — but the simulation never runs on the paint path.

**Attraction.** For every pair:

```
a       = 0.65 · cosine(i, j) + 0.35 · traits(i, j)
traits  = min(1, Σ_shared log(1 + N / df_v) / 3)
```

Cosine comes from the Phase 0 TF-IDF vector, negative values clipped to 0. Trait weight follows rarity, so sharing `serif_didone` pulls harder than sharing `pink`. An edge is drawn when `a ≥ 0.55`; opacity follows `a`. Likeness is solid, shared traits only is dashed; a pair with both lists both reasons in the edge tooltip.

**Compute, then animate.** Cold layout: 300 fixed `d3-force` ticks off-screen. Insertion: a pinned 2-hop sub-simulation, 52 ticks, non-boundary displacement capped at 40 units. Query: 85 ticks with lens forces. Each produces a target array; the renderer tweens to it over 550–900 ms. Frame rate can never change the outcome, and clearing a query lands exactly on the stored home coordinates.

Forces: charge −900 (θ 0.9, cut at 1,800), one spring per edge with rest length 220→76 as `a` rises 0.55→1.0 and strength 0.10→0.40, top-6 springs per node plus a top-3 floor so nothing is springless, centring 0.0012, collision radius 34–74, velocity decay 0.45, max step 12 units. Mean-field repulsion between region centroids (κ 45,000) keeps regions apart without a second integrator. **Never `forceCenter`** — it translates the field and destroys persistence.

**No simulation on launch.** Positions load from `layout` and are used as-is. Seeded from `mulberry32(hash(asset_id))`; a force-constant change bumps `layout_version` and triggers one explicit full relayout with a notice.

**Query lens.** Matched nodes gain a pull toward the winning cluster's centroid; unmatched nodes lose centring, dim to 0.25, and drift outward by at most 120 units. The tween is staggered — far nodes start late and travel fast, which reads as a gathering wave rather than a zoom. The camera moves only if the winner is mostly off-screen, and only after 300 ms.

**Semantic zoom.** Dot below 0.4, thumbnail 0.4–1.2, full asset above 1.2. **The field stays a field at every zoom** — thumbnails grow in place, and nodes push apart radially inside the selected region so they do not overlap. The evidence grid lives in the right column and never replaces the map. Edge budgets: ≤120 at library zoom, ≤24 at region and references, ≤6 at detail.

**Region boundary.** A 3% ink radial tint always; a 1px hairline hull only on the selected region, or on the query winner while a query is active (the winner takes priority if both exist). Hulls everywhere would imply crisp membership the data does not have.

**Hit testing.** Pointer resolves against a world-space grid (cell 128 units), edges sampled every 24 units, tolerance constant at 8 screen pixels. No node is an HTML element.

**Accept:** 120 nodes settle in ≤1.5 s; identical library + seed yields identical positions to the pixel; clearing a query restores exact home coordinates; no zoom level exceeds its edge budget; clicking an edge opens the traits behind it; no DOM node exists per item.

### S6 — Cluster card and inspector

**Status (2026-12-10):** Done — the answer sheet renders in the right window on
Search: grade word + hairline rule, labelled counts, confidence sentence,
evidence rows with reasons, facet chips, source popover, near-miss disclosure and
a pinned runner-up footer. `nothing` still names its nearest rows. The asset
inspector stays in the same column. The Clusters page is still group strips.

The card lives in the right column, not on a page of its own. Evidence grid, facet chips, source count that opens origins, confidence sentence, near-miss list, and the five state banners. **The runner-up is pinned in the footer**, so it is visible at every scroll position — that is the trust rule, not a layout preference. Clicking a node swaps the column to the asset inspector; clicking empty space or a region returns to the card.

**Accept:** all five states render from fixtures without touching the engine; every number and edge on the card links to real rows.

### S7 — Review

**Status (2026-12-11):** Done — the queue is derived from persisted rows and every action writes a durable correction.

Four sections with counts: `uncertain` claims (confidence < 0.5), fact conflicts, accepted-but-not-merged claims, and `failed_permanent` jobs. Accept / reject / edit / retry per claim, keyboard-first. Rejection removes the value from `assets.facets_json`, writes `correction(rejected)`, and changes the next query. Accept writes `correction(accepted)`; a conflict accept deliberately overrides the measured fact and resolves to the hypothesis. Edit supports the closed vocabulary and free-text overrides inside cardinality. Retry resets the attempt budget and requeues.

**Accept met:** rejecting a facet writes a correction, removes the asset from that cluster, and survives restart; re-running the agent does not resurrect it.

### S8 — Eval harness

**Status (2026-12-13):** Proxy gate done — `evals/run.py` copies the real
database, starts the sidecar against the copy, scores the 12 queries and runs
the app engine in parallel for parity. The 12-task timed human pass is still
pending.

`evals/run.py` → `report.md`.

**Query set (12):**

| # | Query | Role |
|---|---|---|
| 1 | `dithering` | technique, thin risk |
| 2 | `red` | hue axis, palette proximity |
| 3 | `wide font` | `type_style.extended` |
| 4 | `halftone` | near-miss twin of 1 |
| 5 | `website heroes` | `format.website` + `composition.hero` |
| 6 | `editorial spreads` | `format.editorial_page` |
| 7 | `didone` | type class |
| 8 | `grotesque` | type class, near-miss twin of 7 |
| 9 | `didone editorial` | conjunction, expect strong |
| 10 | `didone poster` | conjunction, expect thin conjunction |
| 11 | `editorial` | control: single anchor must beat the pair |
| 12 | `diagonal gradient mesh` | control: nothing yet, no dead end |

**Proxy metrics per query:** `first_good_rank` (1-based position of the first labelled-good asset in the region's evidence, 99 if absent), `state_correct` (does the grade bucket match the label), `field_stable` (same query twice returns the same layout), `dead_end` (bool).

**Pass (proxy, verified):** mean `first_good_rank` ≤ 3.0 · `state_correct` ≥ 10/12 · `field_stable` = 12/12 · `dead_end` = 0 · client parity 12/12. The labels live in `evals/labels.json` and are derived from corpus `demo_tags`; the `nothing` query is excluded from the mean rank.

**Human pass:** 12 timed tasks, map + inspector vs. filtered grid, same corpus. Record seconds to first useful reference and preference. Run once, after the proxy passes.

### S9 — Shell and first run

**Status (2026-12-13):** Done — the shell, three-step first run and labelled
anatomy exist. A packaged build with no library shows the first run instead of
sample rows; the dev fixture carries a visible synthetic-data banner. The Map
appearance section adds a base-edge-brightness slider (0.5×–3×) that persists.

Inbox / Explore / Review. First run is three steps — add references, enrich (with the exact OpenCode command to copy), ask — plus a labelled anatomy figure of a cluster card. No fake library rows; the demo library is Phase 1.

**Accept:** an empty library is usable, honest, and never shows sample data pretending to be real.

---

## 5. Order and dependencies

```
S0 ─────────────────────────┐
                            ▼
S1 ──▶ S2 ──▶ S3 ──▶ S4 ──▶ S5 ──▶ S6 ──▶ S7 ──▶ S8 ──▶ S9
```

S0 must finish before S4's real corpus run, but nothing else waits on it. S4 can be built against 20 hand-labelled fixtures from S0.

Enrich **60 assets first** (the ones the 12 queries need) — two agent sessions at ten batches each — then run the gate, then finish the other 60.

The re-planned execution order after the 2026-12-09 audit is **N1–N10** in
[current-state.md](current-state.md). It keeps this dependency chain but puts the
desktop runtime and the answer card ahead of enrichment, because the current app
cannot start its sidecar and never renders the receipts the gate measures.

---

## 6. Deliberately not built

Demo library · sqlite-vec · three-plus anchors · negation · accounts · sync · sharing · local VLM · dithering detector · font classifier model · WebGL renderer · perpetual animation · export.

Each has a reason to exist later. None of them is on the path to the gate.

---

## 7. Debt ledger

| Debt | Why it's acceptable now | When to pay |
|---|---|---|
| Cohesion floor 0.35 is a guess | No calibrated model yet; the gate is comparative, not absolute | When the real vectoriser is chosen |
| TF-IDF instead of embeddings | 120 assets, closed vocabulary; fast and deterministic | After 20 real queries show where it fails |
| Brute-force vectors | 120 × ~400 dims is microseconds | Above ~5k assets |
| All-pairs similarity matrix is O(n²) | 120² is 14k pairs, ~1 ms in numpy; d3's own forces are already quadtree-approximated | Above ~2,000 assets, return a sparse top-8 list from the sidecar |
| The 2D projection distorts distance | Scoring happens in full space; the map shows, the card argues | When the field passes ~1k assets |
| Live relayout costs spatial memory | Deterministic seed plus persisted home positions make it recoverable | Watch in the first usability test |
| Region labels may not match visible blobs | Words come from vector clusters, placement from geometry; a density-derived label could not be clicked through to a card | Revisit if users point at a blob and get a different card |
| Model provenance is declared, not observed | The MCP server cannot see which model OpenCode runs | When OpenCode exposes it |
| One conjunction pair | Proves the mechanic without the general scorer | Phase 1 |
| No demo library | User chose personal-only for now | Phase 1 |
| No font classifier | Metadata is exact for font files; images stay unclassified | Phase 1 |
