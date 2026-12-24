# Real-250 pass — plan

**Status:** S0–S2 complete 2026-12-18; findings in `README.md` await approval
before S3. No app or DB fixes applied.
**Goal:** re-test every known audit/backlog item and measure the app on the
**real 250-asset library** (not the 120 curated corpus, not the synthetic
500-clone library), then fix only what the evidence ranks.

The synthetic 500-node proof validated geometry at scale. It could not validate
the real corpus because its clones kept the curated regions and facets. The
real 250 library is materially different, and a read-only snapshot already shows
gaps the old gates could not see:

| Real-250 snapshot (live DB, read-only) | Value |
|---|---:|
| Assets / embedded / layout rows | 250 / 250 / 250 |
| Kinds | 40 font, 20 web, 190 `website_screenshot` |
| Facts | 8,367 (every asset has facts; captures have ~37 each) |
| Harvest provenance rows | 191 across 5 platforms (`asset_sources` 251 total) |
| **Captured sites in region `Library`** | **190** |
| **Captured sites with non-empty facets** | **0** (only the 60 curated rows have facets) |
| `region_defs` total | **60**, stale vs 250 assets; `/query` reads this table |
| Enrichment jobs | **202 queued**, 0 hypotheses, 0 corrections |
| Queue | 206 rows: 191 captured, 6 skipped, **9 pending** (Hoverstat) |

Those are the headline questions for this pass: is 190 sites in one
unclassified lobe and an answer engine that only understands the 60 curated
rows acceptable, and what does that do to layout, query, labels and
performance at 250?

## 1. Scope

### In scope

1. **Item ledger sweep** — every known audit item, residual, matrix finding and
   open backlog item gets a disposition: retest-pass, fix, accept-and-document,
   or defer (with owner/reason).
2. **Real-250 performance pass** — production build, sidecar on a DB copy, all
   audit specs and sidecar endpoint measurements on the actual 250 assets,
   headed on the RTX 2060 where frame timing matters.
3. **Real-corpus behavior and honesty** — search/answer grades, map grouping,
   Library at 250 tiles, detail facts and provenance, Clusters/Approve/Audit
   with real data, empty/thin states.
4. **Targeted fixes** — only findings ranked P0/P1 (and cheap P2s explicitly
   approved), each with a spec/probe before and re-measurement after.
5. **Re-validation + report** — rerun the gates, write the report, update
   `docs/current-state.md` and `docs/audit/issues.md`.

### Out of scope unless separately approved

- Redesign, new visual direction, new sourcing platforms or new bulk captures.
- Running a full LLM enrichment over 202 assets (the six-image OpenCode spike
  remains a separate approval; the pass will measure and report the gap).
- The N8 timed 12-task human pass (needs a person).
- Committing changes (no commit unless asked).

## 2. Ground truth and safety

- **Backup first:** `python sourcing/backup.py` records DB + library snapshot;
  keep the path and integrity result in the report.
- **Never write the live DB/library in audit runs.** Use `audit/runtime.py`,
  which copies the live DB to git-ignored `audit/.work/` and opens the library
  read-only. Live DB path is only read.
- **Production build** on `vite preview` (port 4173); dev-server timings are not
  gates.
- **Frame numbers headed** on the RTX 2060 (ANGLE D3D11) and the renderer
  recorded. Headless is used only for functional checks and labelled as
  software/upper-bound.
- **No fixes during measurement.** Slices S0–S2 produce the finding ledger; fix
  slices start only after approval of the ranked findings.
- Artifacts go to `audit/artifacts/<run-id>/real-250/…` (git-ignored) and the
  report to `docs/audit/2026-12-18-real-250-pass/README.md`.

## 3. Item ledger to clear

### Existing audit findings (A-001 – A-017)

All were fixed in `15cde05`; the pass re-runs `field`, `viewports`,
`clarity`, `interaction`, `matrix`, `startup`, `read-surfaces`, `memory` and
`camera` against real 250, plus the sidecar tests. Each gets a one-line
regression verdict; any reopened item becomes a fix slice item.

### Residuals and known findings

| ID | Item | Pass treatment |
|---|---|---|
| R1 | Rare render-only long frames (hover/query/clear, 12–204 ms; 108 ms hover at synthetic 500) | **GPU-side attribution** with Chrome trace categories (`gpu`, `viz`, `cc`, `blink.user_timing`) on hover/query/clear, plus frame capture; attribute texture upload / draw / compositor or record inconclusive |
| R2 | Edge hover unreachable at fit | Settled as zoom-in-only affordance; verify interaction spec still passes |
| R3–R5 | Selected-card contrast, decorative divider, zoom-control clip | Regression check via contrast/read-surface probes |
| Matrix 7 findings | Settings controls under corner preview (900×700 3, 1024×768 2, 1280×720 2, 1366×600 4); answer sheet 63 px past dock at 1366×600 × 3 modes | Re-run matrix, check whether assertions are current or stale, then fix layout or document accepted limitation with exact numbers |
| Scale residual | Orbit projection collisions (56–101 pairs <8 px at synthetic 500) while 3D separation holds | Re-measure on real 250; record whether the inherent-collision note still holds |
| Scale spec | Hard-codes the 500 synthetic count | Parameterize expected count (default 500, env override) so the same gate runs on real 250 without weakening 500 |
| Harness drift | Revalidation noted matrix/memory/read-surface assumptions | Confirm fixed; leave no stale assertions |

### Open product / sourcing backlog

| Item | Pass treatment |
|---|---|
| 9 pending Hoverstat queue rows | Re-check queue/state; leave pending unless app/capture changes are approved (capture is separate) |
| SiteInspire 429; SiteInspire/Httpster DOM selector verification | Not part of app fixes; record status, retry SiteInspire only cautiously if a harvest is requested |
| N8 timed 12-task human pass | Manual; list as still pending |
| Sidecar freeze + `fovica-mcp` on PATH | Record status; defer unless approved |
| Random per-launch token; live-sidecar integration test | Record status; potential fix slice if approved |
| Six-image OpenCode enrichment spike | Manual/live-model; report the 202 queued jobs and the query impact, do not run unless approved |
| `graphify` scratch files (`sidecar/reorder*.py`) | Verify gone; note if still present |

### New real-corpus findings to confirm and rank

1. **Stale `region_defs`.** Table sums to 60 curated assets; 190 captured rows
   sit in region `Library`; `/query` returns the stale counts/region list while
   the field draws 250 nodes. Check map labels, cluster card counts and region
   filter for contradiction.
2. **190 captured sites have empty facets and one region.** Measure layout
   occupancy/nearest pairs of the 190-node `Library` lobe; check labels, edge
   coverage, region-tier thumbnails, and whether `Clusters` is useful or says
   "Library: 190".
3. **Search/answer quality on real data.** Run the existing 12-label eval
   against a copy of the real DB; run design queries that should match captured
   sites (e.g. portfolio, editorial, sans, dark, 3-D, minimal) and check grades,
   evidence counts, near-miss copy, lit/card parity. Determine whether the
   honest `thin`/`nothing` behavior is correct-but-useless or a bug.
4. **Deterministic facts exist but are not facets.** 190 captures have
   palette, dominant colour, dHash, H1 font family/size/weight, dimensions,
   canonical, robots/terms metadata. Decide in the findings whether to derive
   facets deterministically from these facts (with provenance), or to keep
   facets enrichment-only and make the UI honest about "not classified yet".
5. **Enrichment backlog.** 202 queued jobs / 0 hypotheses: what the Approve and
   Audit pages show, whether queued jobs block or mislead, and what the UI says
   about unanalyzed captures.
6. **Provenance and detail on real captures.** Multi-source rows, platform
   labels, source host, listing URL/title, rights, capture metadata
   (`robots`, `terms_basis`, viewport, pages captured), three-screen crop
   dimensions, missing/odd metadata, duplicate handling (`wip.llc` → Oliver Du
   Puy). Also check the mixed kinds (`web` vs `website_screenshot`).
7. **250-tile Library and mosaic.** Scroll reach, sort/filter counts, tile
   thumbnail load/error count, DOM size, scroll frame cost, detail open from
   tile and from evidence, keyboard focus return.
8. **Ingest/sourcing data sanity.** Integrity check, hidden/superseded/retired
   rows, duplicate canonical URLs, thumbnail file presence, zero-byte/problem
   images, fact coverage per kind.

## 4. Execution slices

### S0 — Prep and baseline (30 min)

- Confirm working tree status and do not disturb uncommitted changes.
- Backup live DB/library; record integrity and counts.
- Run sidecar suite, app typecheck/build/lint, corpus checks (record exact
  counts; docs currently say 121 sidecar tests).
- Confirm port 8765/4173 free, start `audit/runtime.py` copy + production
  preview, verify `/health` reports 250 assets and fixture banner is absent.

### S1 — Real-corpus behavior pass (measurement only, no fixes)

- Read-only DB inventory (counts above, region/facet/fact/source distributions,
  `region_defs`, hidden rows, duplicates, thumbnails present, queue-state).
- Run `python evals/run.py` against the real DB copy and record the 12-query
  result table (grades, ranks, parity, any exceptions).
- Drive the UI at 1440×900 in dark/light: Search queries above, clear/hide/
  show answer, source popover, near-miss disclosure; Library 250 scroll/sort/
  filter/detail; Clusters; Approve; Audit; Upload; Settings; detail of font,
  curated web, and harvested `website_screenshot` assets. Capture screenshots
  and console/network errors.
- Produce the **real-data finding list** with severity and evidence paths,
  including the answers to: is `Library`/empty-facets a bug to fix or a
  documented "not enriched" state? Does stale `region_defs` affect query/UI?

### S2 — Performance pass on real 250 (measurement only)

Run all suites against the runtime copy and production build; record one JSON
per run plus screenshots and environment (GPU/ANGLE, asset count, bundle bytes).

| Spec / probe | What it answers | Gate / budget |
|---|---|---|
| `baseline.spec.ts` (P0) | 250 nodes, startup, idle/orbit/zoom/hover/select/query frames, errors | FCP ≤ 1.0 s, assets response ≤ 1.0 s warm, 250 nodes ≤ 2.5 s, p95 < 16.7 ms per scenario, idle longest < 50 ms, 0 console/page/HTTP errors |
| `startup.spec.ts` (P1) | cold vs warm load, long-task attribution, bundle raw/gzip | Same budgets; list every long task; no unexplained >200 ms; record sidecar cold start |
| `interaction.spec.ts` (P2) | frame budget, hover trace, selection attribution, input latency | p95 < 16.7 ms; input p95 under one frame; longest documented |
| `clarity.spec.ts` (P3) | tiers, thumbnails, labels, themes, selection/query, lit = count | 0 silent failed previews; lit count == card count; screenshot review |
| `read-surfaces.spec.ts` (P4) | contrast, clipping, scroll, keyboard, real-data honesty on all pages | 0 AA failures; no unreachable controls; no fixture copy; focus returns |
| `matrix.spec.ts` (P5) | 9 viewports × 3 modes, 250 nodes | 0 errors; record every `answerClip` / preview-covered finding; no horizontal overflow or clipped control |
| `memory.spec.ts` (P6) | 10 laps + idle, 250 ready previews, heap/texture/DOM drift | Warmed growth < 20% or explained; DOM/textures stable; frame drift < 2 ms; 250 previews steady |
| `camera.spec.ts` | pan, pointer zoom, pitch, pivot orbit, Fit | Pass |
| `scale.spec.ts` (parameterized) | real-250 packing, 3D separation, edges, labels, tiers, query | 250 distinct marks; nearest pair ≥ 10 px; 0 pairs < 8 px; edge budget 120/24/6; dense labels inside map; query lights == card |
| Sidecar API microbench (new small probe, read-only) | cold start; `/assets` payload + p50/p95; `/layout` cached + recompute; `/edges`; `/query` cold (torch load + text embed) and warm; `/similar`; 250 concurrent `/thumbnails` | Record first; confirm budgets after baseline (`/assets` warm ≤ 1 s; thumbnail 200s; no errors). Compare with prior 500-node numbers (layout ~37 ms, assets ~460 ms) |
| R1 GPU trace | attribute rare long frames on hover/query/clear | Evidence from trace spans; if no repro, record run count and treat as intermittent |
| Thumbnail waterfall | 250 preview loads by zoom tier, cache headers, network timing, memory impact | Record how many load at fit vs region/detail tier, total bytes/time, no 4xx/5xx |

### S3 — Ranked fixes (only after S1/S2 findings are approved)

Order by user impact, smallest slice first; each slice gets a failing probe or
spec before the change and a re-run after. Likely candidates (confirmed by
measurements):

1. **F1 — Real-data map/query consistency.** Fix stale `region_defs` and the
   region assignment/grouping of 190 captured sites so map, Clusters card and
   query agree; parameterize the scale gate for real 250.
2. **F2 — Real-data semantics.** Either derive deterministic facets from
   measured facts (palette/hue, H1 typography, etc., with source noted) or make
   unclassified captures explicit in Search/Library/Clusters; re-run `evals/`
   and query screenshots. Owner decision required if it changes the taxonomy.
3. **F3 — Performance findings.** R1 attribution/fix if actionable; sidecar
   endpoint/startup/thumbnail/memory fixes only if a budget is missed.
4. **F4 — Layout residuals.** Matrix findings (Settings under preview, answer
   dock at 1366×600) if still real; otherwise fix stale assertions and record
   accepted limits.
5. **F5 — Audit regressions.** Any reopened A-items, one small slice each.
6. **F6 — Approved backlog items.** Only if explicitly requested (e.g., the 9
   pending Hoverstat captures or sidecar packaging/token work).

### S4 — Re-validation, report, docs

- Re-run full sidecar tests, typecheck/build/lint, `evals/run.py`, all audit
  specs on real 250 (and re-run the 500 scale gate if layout/scene touched).
- Write `docs/audit/2026-12-18-real-250-pass/README.md`: environment, method,
  item ledger with dispositions, real-data findings, metrics before/after,
  artifacts, accepted residuals, open items.
- Update `docs/current-state.md`, `docs/audit/issues.md` and the audit metrics
  if budgets changed. No commit unless asked.

## 5. Commands (reference)

```powershell
# S0
python sourcing/backup.py
$env:PYTHONPATH='sidecar'; python -m pytest sidecar\tests -q
cd app; npx tsc -b; npm run lint; npm run build

# runtime copy + sidecar (never the live DB)
python audit/runtime.py                 # audit/.work DB copy, 8765, token dev
# in another shell, production preview
cd app; npx vite preview --port 4173 --strictPort

# audit specs (headed for frame numbers)
$env:FOVICA_AUDIT_NO_SERVER='1'
$env:FOVICA_AUDIT_HEADED='1'
npx playwright test -c playwright.audit.config.ts baseline.spec.ts startup.spec.ts interaction.spec.ts
# ... clarity, read-surfaces, matrix, camera, memory, scale (real-250 override)

# evals on a DB copy
$env:PYTHONPATH='sidecar'; python evals\run.py
```

## 6. Decisions for the owner

1. **Proceed with S0–S2 first** (backup, item ledger, real-250 behavior and
   performance measurements) and return with ranked findings before any fix?
2. If S1 confirms 190 captured sites are unclassified, is the preferred
   direction **(a)** derive deterministic facets/regions from measured facts so
   the map and search work now, or **(b)** keep classification enrichment-only
   and make the "not analyzed yet" state explicit while the 202-job enrichment
   backlog waits?

No code or data changes have been made for this plan.
