# Fovica — Phase 0 Build Plan

**Status:** Ready to build · **Date:** 2026-11-15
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
| Enrichment | OpenCode over MCP | No model shipped, no key stored |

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

job(id, asset_id, priority, status, attempts, lease_until, last_error,
    created_at, updated_at)

vector(asset_id, model, dim, blob)

layout(asset_id, x, y, seed, iterations, computed_at)
  -- persisted home position; the sim resumes here on launch

correction(asset_id, facet, value, verdict, created_at)

conflict(asset_id, facet, fact_value, hypothesis_value, resolved)

cluster_cache(query_hash, payload_json, created_at)
```

Indices: `job(status, priority, created_at)`, `hypothesis(asset_id, status)`, `fact(facet, value)`, `asset(sha256)` unique.

---

## 4. Slices

Each ends in something visible, with an acceptance line that isn't "it compiles."

### S0 — Corpus and dictionary *(gates S4; runs in parallel)*

- Assemble 120 assets: 40 images, 40 font specimens, 20 PDF pages, 20 URL captures.
- Open licences only: CC0, CC BY, CC BY-SA, public domain, SIL OFL. One manifest row per asset: `id, path, kind, source_url, creator, license, collected_at, notes`.
- Pick so all three demo pairs are co-showable: Didone × editorial (the shipped pair), halftone × poster, wide grotesque × website hero.
- Write `schema/facet-dictionary.json` v1: the closed values, aliases, definitions, parent terms.
- Hand-label 20 assets as gold for checking the agent.

**Accept:** 120 files, 120 manifest rows, Didone × editorial co-visible in ≥4 assets from ≥3 origins, every one of the 12 eval queries answerable by hand.

**Risk:** this is the least technical slice and the most likely to slip. If a demo pair can't be co-shown from open assets, the pair changes — not the rule.

### S1 — Library spine

Tauri window, React shell, FastAPI sidecar on a random loopback port, SQLite with WAL.

- Import by file picker, drag-drop, clipboard paste.
- SHA-256 on ingest; identical hash collapses to one asset row with multiple sources.
- Copy originals into `library/<aa>/<sha256>.<ext>`.
- List view: thumbnail, kind, source host, status.

**Accept:** import 40 files, restart the app, everything persists; importing the same file twice yields one row and two sources.

### S2 — Deterministic facts

- **Fonts:** `fontTools` → family, subfamily, `OS/2.usWeightClass`, `usWidthClass`, `fsType`, `fvar` axes, glyph count. Render a specimen with Pillow (alphabet, numerals, paragraph at three sizes) and store it as a `font_specimen` asset.
- **PDFs:** `pypdfium2` at 150 DPI, one asset per page, cap 50; `pypdf` for text; page geometry.
- **Images:** dimensions, aspect, dominant palette by k-means in LAB (k=5), perceptual hash for near-dupes.
- **URLs:** Playwright at 1440×900, viewport + first 3 screens, title/meta/OG/canonical, blocked private and loopback IPs, no cookies.

**Accept:** family and width correct on all 40 font specimens by spot-check; zero inferred families anywhere; a blocked private URL fails loudly rather than silently.

### S3 — MCP enrichment loop

Per the runtime agent spec: three tools, 15-minute leases, structural + vocabulary + conflict gates, hypothesis promotion, repair-once, provenance.

**Accept:** agent processes 20 assets end to end; killing the agent mid-batch leaves no stuck leases after expiry; re-running a completed batch changes no rows; a deliberately invalid value rejects the whole payload and records `vocabulary_violation`.

### S4 — Cluster engine

**Query parse.** Lexicon + alias match against the facet dictionary fills slots. Four slot kinds:

| Slot | Example | Handling |
|---|---|---|
| facet value | `wide font` → `typography_width=wide` | exact vocabulary match |
| media/role pair | `website heroes` → `medium=website` + `role=hero` | two slots, one candidate each |
| colour | `red` → nearest palette entry in LAB | distance, not equality |
| free text | anything left | TF-IDF match against `summary` |

**Candidate set.** Assets matching *any* slot, scored by slot coverage. Soft, never a hard AND — that is where dead ends come from.

**Cluster.** Vectorise `summary` + fact text with a `Vectorizer` interface (Phase 0 implementation: TF-IDF, cosine). Average-linkage agglomerative on the candidate set. Take the three tightest clusters with size ≥2 and cut the rest.

**Score.** Weighted geometric mean, weights `support .15, strength .25, cohesion .20, specificity .20, evidence .10, distinctiveness .10`. Component definitions as §17 of the decision log. Cohesion uses a **provisional floor of 0.35 cosine** — uncalibrated, recorded as debt, revisited when the real vectoriser lands.

**Conjunction (one pair only).** For `Didone × editorial`, build three candidate sets: A, B, A∩B. Score all three, take the max. The card names what it beat. If A∩B has fewer than 2 assets, the state is **thin conjunction** and the card shows A and B separately with "no single reference shows both."

**Never-empty chain.** Top cluster (strong/emerging/thin) → if no cluster of size ≥2, best single asset plus its 3 nearest as a thin card → if nothing matches, nearest facet values by summed confidence + capture action.

**Accept:** 12/12 queries return a card; synthetic-vector unit tests cover all five states; a query with no lexical or facet match returns "nothing yet" rather than an exception.

### S5 — Map surface

The primary surface. One canvas, one camera transform, one force simulation.

**Attraction.** For every pair:

```
a       = 0.65 · cosine(i, j) + 0.35 · traits(i, j)
traits  = min(1, Σ_shared log(1 + N / df_v) / 3)
```

Cosine comes from the Phase 0 TF-IDF vector, negative values clipped to 0. Trait weight follows rarity, so sharing `serif_didone` pulls harder than sharing `limited_palette`. An edge is drawn when `a ≥ 0.55`; opacity follows `a`.

**Layout.** `d3-force`: many-body repulsion, one spring per edge whose rest length shortens as `a` rises, weak centering, collision radius 18px. Positions are seeded from `mulberry32(hash(asset_id))`, so the same library always produces the same home arrangement. Positions persist to `layout`; a relaunch resumes rather than reshuffles.

**Query lens.** Setting a query re-heats the simulation (`alpha = 0.5`). Matched nodes gain attraction to the query centroid in proportion to their match; unmatched nodes lose centering and dim to 0.25. It settles in ≤1.5 s, then stays put. Clearing the query restores the home forces and the field returns to its stored positions.

**Semantic zoom.** Camera scale decides what a node *is*: a labelled dot below 0.4, a thumbnail at 0.4–1.2, the asset above 1.2. Region labels appear only at library zoom. The edge threshold tightens as you zoom out — at library zoom only the strongest 5% are drawn. That is the difference between a map and a hairball.

**Hit testing.** Pointer hover resolves against a spatial grid, never the DOM. No node is an HTML element.

**Accept:** 120 nodes settle in ≤1.5 s; identical library + seed yields identical positions to the pixel; clearing a query returns within 2 px of home; no zoom level draws more than 400 edges on the 120 corpus; clicking an edge opens the traits behind it.

### S6 — Cluster card and inspector

The card lives in the right column, not on a page of its own. Evidence grid, facet chips, source count that opens origins, confidence sentence, runner-up with its loss reason, near-miss list, and the five state banners. Clicking a node swaps the column to the asset inspector; clicking empty space or a region returns to the card.

**Accept:** all five states render from fixtures without touching the engine; every number and edge on the card links to real rows.

### S7 — Review

Only uncertain fields: `uncertain` entries, confidence < 0.5, conflicts, and `failed_permanent` assets. Accept / reject / edit per field, keyboard-first.

**Accept:** rejecting a facet writes a correction, removes the asset from that cluster, and survives restart; re-running the agent does not resurrect it.

### S8 — Eval harness

`evals/run.py` → `report.md`.

**Query set (12):**

| # | Query | Role |
|---|---|---|
| 1 | `dithering` | technique, thin risk |
| 2 | `red` | colour, palette path |
| 3 | `wide font` | font attribute |
| 4 | `halftone` | near-miss twin of 1 |
| 5 | `website heroes` | medium + role |
| 6 | `editorial spreads` | medium + role |
| 7 | `didone` | font class |
| 8 | `grotesque` | font class, near-miss twin of 7 |
| 9 | `didone editorial` | conjunction, expect strong |
| 10 | `didone poster` | conjunction, expect thin conjunction |
| 11 | `editorial` | control: single anchor must beat the pair |
| 12 | `diagonal gradient mesh` | control: nothing yet, no dead end |

**Proxy metrics per query:** `first_good_rank` (1-based position of the first labelled-good asset in the region's evidence, 99 if absent), `state_correct` (does the grade bucket match the label), `field_stable` (same query twice returns the same layout), `dead_end` (bool).

**Pass:** mean `first_good_rank` ≤ 3.0 · `state_correct` ≥ 10/12 · `field_stable` = 12/12 · `dead_end` = 0.

**Human pass:** 12 timed tasks, map + inspector vs. filtered grid, same corpus. Record seconds to first useful reference and preference. Run once, after the proxy passes.

### S9 — Shell and first run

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

Enrich **60 assets first** (the ones the 12 queries need), run the gate, then finish the other 60.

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
| Force layout is O(n²) per frame | 120 nodes is 7,140 pairs, trivial at 60fps | Above ~800 nodes, switch to Barnes-Hut |
| The 2D projection distorts distance | Scoring happens in full space; the map shows, the card argues | When the field passes ~1k assets |
| Live relayout costs spatial memory | Deterministic seed plus persisted home positions make it recoverable | Watch in the first usability test |
| One conjunction pair | Proves the mechanic without the general scorer | Phase 1 |
| No demo library | User chose personal-only for now | Phase 1 |
| No font classifier | Metadata is exact for font files; images stay unclassified | Phase 1 |
