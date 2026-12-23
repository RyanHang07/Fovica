# Audit issues

One row per issue. Ranked by severity, then by how often it reproduces. No fix
starts until the audit report is approved.

## Template

```markdown
### A-000 — Short title

| Field | Value |
|---|---|
| Severity | P0 / P1 / P2 / P3 |
| Area | startup / map perf / map clarity / read surface / matrix / memory |
| Slice | P0–P6 |
| Viewports | e.g. 1280×720, 1440×900 |
| Modes | dark / light / high contrast |
| States | home / query / detail / Library / … |
| Evidence | `audit/artifacts/<run>/screenshots/...png`, JSON path, trace |
| Reproduces | n/n runs |

**Observed:** one sentence.

**Expected:** one sentence.

**Measurement:** number versus bar.

**Repair direction:** smallest change that closes it.
```

## Real-250 pass (2026-12-18) — awaiting approval

Measured on the real 250-asset library; no fixes applied. Full report:
`docs/audit/2026-12-18-real-250-pass/README.md`.

| ID | Sev | Area | Issue | Evidence |
|---|---|---|---|---|
| R250-01 | P0 | classification / eval | 190 captures unclassified (0 facets, one `Library` region); eval gate **fails** mean rank 54.45 (n=11), state 5/12 | `real-250/inventory.json`, `evals/report.md` |
| R250-02 | P1 | map / query | `region_defs` sums to 60 (incl. 4 zero legacy regions, no `Library`) while the field renders 250 | `real-250/inventory.json` |
| R250-03 | P1 | map packing | Real-250 scale gate **fails**: 168 distinct marks of 250; nearest 6.66 px, 124 pairs <8 px | `scale-250.json` |
| R250-04 | P1 | query latency | First embedding query blocks 14.5 s sidecar / 16.6 s UI on fresh runtime; warm 40–482 ms | `real-250/sidecar.json`, `real-250/ui-walkthrough.json` |
| R250-05 | P1 | Clusters | Cluster click queries `Library` but stays on Clusters with stale status and no answer | `real-250/ui-walkthrough.json` |
| R250-06 | P1 | captured detail | Hides rights/terms/capture metadata, shows "License: Not recorded", font-only "Specimen sheet / Regular" copy, no browser frame, no source links | `real-250/ui-walkthrough.json`, detail screenshots |
| R250-07 | P2 | map perf | GPU-attributed long frames: initial 900 ms settle, query/clear 133–137 ms (GPU finish-paint 118.5–124 ms), hover clean; baseline select/zoom budget misses | `real-250/r1-gpu-trace.json`, `interaction-p2.json`, `run.json` |
| R250-08 | P2 | capture data | 6 suspicious captures (3 Vercel checkpoints, 1 Framer not-found, 1 404, 1 false positive); duplicate host; missing h1/meta on some captures | `real-250/inventory.json` |
| R250-09 | P2 | Library taxonomy | 190 captures folded under "Links" (Links 210); no captured-sites filter | `real-250/ui-walkthrough.json` |
| R250-10 | P3 | Library tiles | 12/80 sampled tiles clip 4 px under `overflow: hidden` | `real-250/ui-walkthrough.json` |
| R250-11 | P3 | matrix harness | 7 matrix failures are stale assertions: Settings sidebar and `.ans-body` do scroll; verified reachable | `matrix-p5.json`, `real-250/ui-walkthrough.json` |

**Open decision (R250-01):** (a) derive deterministic facets/regions from
measured facts now, or (b) keep classification enrichment-only and make "not
analyzed yet" explicit while enrichment waits.

### R250-08 disposition (2026-12-22)

- **Bad captures marked, not retired.** Five confirmed rows are marked
  `capture_meta.quality.state="suspect"` with a `capture_quality` fact and a
  per-kind `capture_meta.completeness` record plus `capture_completeness` fact:
  - `ast_261058e87ee44126` Vercel Security Checkpoint (`makingsoftware.com`)
  - `ast_44c66abb3b384b08` Vercel Security Checkpoint (`icebug.com`)
  - `ast_9d2623eb9a87440b` Vercel Security Checkpoint (`viget.com`)
  - `ast_e1c56d27c1754d05` `Site Not Found | Framer` (`spaces.loversmagazine.com`)
  - `ast_f1fba551fd3c4f01` `Error, Page not found! Ups!` (`cultura-engiadina.ch`)
- **False positive stays `ok`.** Wiz (`ast_19fe9170e0854628`, h1
  `Protect Everything You Build and Run`) is a valid page and remains `ok`;
  quality classification inspects title/h1/short body text and HTTP status,
  never styling or optional metadata.
- **Duplicate host is not a dedupe bug.** The two `www.shopify.com` rows are
  distinct pages (`/editions/spring2026`, `/editions/winter2026`) with
  distinct listings, so they stay separate assets.
- **Missing h1/meta is completeness, not failure.** `website_screenshot`
  completeness tracks 7 measured fields (`title`, `canonical`,
  `meta_description`, `h1`, `h1_font_family`, `viewport_width`,
  `screenshot_frames`); missing optional fields are reported in
  `capture_meta.completeness.missing`, not as a suspect capture.
- **Library preserved.** Backfill updated 190 captures in place; 250 assets
  before and after, 0 retired. Live DB backed up first to
  `fovica.db.bak-20261222-144604`.
- **Implementation:** `sidecar/fovica/ingest/url.py`
  (`classify_capture`, `capture_completeness`), `sidecar/fovica/facts.py`
  (`COMPLETENESS_FIELDS`), `sidecar/fovica/library.py`,
  `sidecar/fovica/seed.py` (`backfill_capture_quality`, idempotent startup
  backfill), `sidecar/tests/test_capture_quality.py`.

## Prior audit items — fixed in `15cde05`, revalidated on real-250

| ID | Sev | Area | Issue | Real-250 disposition |
|---|---|---|---|---|
| A-001 | P2 | map perf | Hover sweep backdrop-filter hitch | Pass regression; residual long frames = R250-07 |
| A-002 | P2 | map perf | Selection paint | Pass in interaction; baseline select p95 41.7 miss = R250-07 |
| A-003 | P1 | map clarity | Blank default field | Pass (p99 155.7 dark / 243.1 light) |
| A-004 | P1 | startup | Cold sidecar eager CLIP import | Pass (ready 1.36–1.61 s); cold query moved to R250-04 |
| A-005 | P2 | map perf / read surface | First query paint | Pass paint (p95 4.3, longest 16.7); wall clock = R250-04 |
| A-006 | P3 | shell | Theme menu stays open | Prior fix stands; not re-run directly |
| A-007 | P1 | read surface | Fixture provenance | Pass (honesty clean); capture metadata gap = R250-06 |
| A-008 | P2 | read surface | `--ink-3` contrast | Pass (0 failures, 14 surfaces) |
| A-009 | P3 | read surface | Near-miss raw slugs | Pass (labels resolved) |
| A-010 | P3 | read surface | Escape loses focus | Pass (focus restored) |
| A-011 | P3 | read surface / modes | High contrast unreachable | Pass (27/27 matrix combos, setting present) |
| A-012 | P2 | matrix / read surface | Answer sheet past dock | Pass behavior (`.ans-body` scrolls); matrix assertion stale = R250-11 |
| A-013 | P2 | matrix / interaction | First click after page swap | Pass (1 attempt all 9 viewports) |
| A-014 | P3 | matrix / motion | Reduced motion overridden | Pass (fresh + persisted) |
| A-015 | P3 | matrix / first run | Empty preview covers step 03 | Pass (0 clipped interactive) |
| A-016 | P2 | matrix / settings | Settings sidebar under preview | Pass behavior (sidebar scrolls); matrix assertion stale = R250-11 |

## Legacy open entries (superseded by the real-250 revalidation)

### A-001 — Hover hitch

| Field | Value |
|---|---|
| Severity | P2 |
| Area | map performance |
| Slice | P2 |
| Viewports | 1440×900 |
| Modes | dark |
| States | home, hover sweep |
| Evidence | `2026-12-14_04-51-57/interaction-p2.json`, `2026-12-14_04-53-57/hover-diagnosis.json` |
| Reproduces | 2/2 interaction runs; 1/2 baseline sweeps in the diagnosis |

**Observed:** A hover sweep over the home field produces one to three frames of
96–217 ms while every other frame stays at 4.3 ms.

**Expected:** no hover-induced frame over 50 ms; p95 under 16.7 ms is already met.

**Measurement:** `hover.frames` longest 216.7 ms (interaction run) and 204.1 ms
(diagnosis). LoAF records 217.6 ms with `blockingDuration` 0, no script entries,
and `renderStart` 1.5 ms before the frame ends; no Event Timing entry over
16 ms. A two-round variant test: baseline 204.1 ms; React hover callback stubbed
8.4 ms; panel `backdrop-filter: none` 8.4 ms; panel hidden 4.3 ms.

**Repair direction:** the right-hand panel's `backdrop-filter: blur(18px)
saturate(1.15)` re-rasters whenever hover state repaints it. Remove the blur from
`.fld-panel` (use the existing 93% opaque surface as a flat fill), then re-run
the same sweep and confirm both the hitch and the visual result. Do not change
the map highlight path, which costs 5 ms.

### A-002 — Selection paint

| Field | Value |
|---|---|
| Severity | P2 |
| Area | map performance |
| Slice | P2 |
| Viewports | 1440×900 |
| Modes | dark |
| States | home → detail |
| Evidence | `2026-12-14_04-51-57/interaction-p2.json`, `2026-12-14_04-54-46/panel-diagnosis.json` |
| Reproduces | 1/2 baseline selections in the diagnosis; tail gone with no backdrop in 2/2 |

**Observed:** The full selection path takes 18.6 ms from pointerup to the next
frame and 34.1 ms to the detail panel, with a 46 ms frame and one 108 ms outlier.

**Expected:** under 16.7 ms at p95 and under 50 ms at worst.

**Measurement:** map-only selection paint is 5.0 ms. Full path: pointerup
latency 18.6 ms, detail visible 34.1 ms, longest frame 45.9 ms. Diagnosis:
baseline 108.3 ms / p99 50 / detail 64.3 ms in round 1 and 8.3 ms / 24.2 ms in
round 2; no backdrop 12.6 ms / 26.8 ms and 8.3 ms / 25.5 ms.

**Repair direction:** the map half is already inside budget. The tail is the
panel blur repaint plus roughly 16 ms of React commit. Fix A-001 first, then
re-measure; only investigate the React commit if a frame still exceeds 50 ms.

### A-003 — Map unreadable at the default zoom

| Field | Value |
|---|---|
| Severity | P1 |
| Area | map clarity |
| Slice | P3 |
| Viewports | 1440×900 |
| Modes | dark, light |
| States | home at the fitted zoom, region tier, asset tier |
| Evidence | `2026-12-14_05-08-58/clarity-p3.json`, tier screenshots, sprite inspection |
| Reproduces | every load at every thumbnail tier |

**Observed:** At the zoom the app lands on (1.03, region tier) the map area is
essentially black: 59% of sampled pixels are under 8/255, p99 is 20.9/255, and no
pixel is brighter than 63. At 0.9 and 2.2 it is the same. The only readable part
of the field is the query web. The 0.25 library tier, which draws dots, is
legible.

**Root cause:** the thumbnails never reach the canvas. Sprite inspection at home
shows `thumbReady: true`, `thumbUrl` set, and `node.thumb.texture` resolving to
Pixi's 1×1 `EMPTY` texture. The sidecar route is `/api/v1/thumbnails/<id>` with
no file extension and returns `application/octet-stream`; Python's `mimetypes` on
Windows has no `.webp` mapping and the stored file is WebP. The panel's `<img>`
elements sniff WebP and render, so the mosaic hides the bug. Pixi resolves an
empty texture instead of rejecting, `thumbReady` becomes true, and the render
loop hides the dot (`dot.visible = false`), so nothing is drawn.

**Expected:** at the fitted default the user sees 120 reference marks.

**Measurement:** map-region luminance (0.02–0.55 × width, 0.12–0.90 × height):

| State | Mean | p99 | Pixels > 200 |
|---|---|---|---|
| Home, region tier, dark | 8.34 | 20.86 | 0 |
| Home with forced dot fallback | 10.20 | **126.50** | 0 |
| Home, base edges 3× | 8.76 | 43.00 | 0 |
| Region tier 0.9 | 8.06 | 20.22 | 0 |
| Asset tier 2.2 | 9.04 | 14.36 | 0 |
| Query lens | 9.76 | 91.24 | 0 |
| Home, light | 240.23 | 243.07 | 99.99% bright |

**Repair direction:** two small changes in one slice. (1) Serve the thumbnail as
`image/webp` explicitly (or add the real extension to the URL) so the texture
loads. (2) Only set `thumbReady` when the loaded texture is non-empty and larger
than 1 px, so any future decode failure leaves the dot visible instead of an
invisible node. Re-shoot every tier and both themes, then rank any remaining
contrast separately. Do not tune node alpha before the textures exist.

### A-004 — Sidecar cold start

| Field | Value |
|---|---|
| Severity | P1 |
| Area | startup |
| Slice | P1 (measured), fix slice later |
| Viewports | n/a |
| Modes | n/a |
| States | cold app launch, sidecar starting |
| Evidence | `audit/artifacts/2026-12-13_23-25-04/startup-p1.json`; `python -X importtime` traces |
| Reproduces | 5/5 measured one-shot starts |

**Observed:** Starting the sidecar from cold takes 11.5–14.5 s before it answers.
The packaged app opens its window immediately and shows the loading state for
that whole time.

**Expected:** the sidecar answers its first request within about 1 s, matching the
N1 claim. The heavy CLIP stack loads lazily on first use, not on import.

**Measurement:** start-to-ready 11.5, 12.0, 12.1, 12.1 and 14.5 s across five
one-shot launches, plus a 13.0 s first launch in P0. `-X importtime` attributes
11,840 ms of the first launch to `fovica.api.app`, of which 10,980 ms is
`fovica.embeddings` pulling in `torch` (1,926 ms) and `transformers` (4,423 ms).

**Repair direction:** stop `fovica/ingest/__init__.py` from importing the
image/font/pdf/url pipelines eagerly, so importing `fovica.ingest.common` from
`fovica.library` no longer triggers the CLIP stack. Make the ingest modules
import on demand and defer `fovica.embeddings` until the first embed call. Then
re-measure time-to-ready and the first query, and confirm the eager path is
gone in the import trace rather than only getting faster.

### A-005 — First query paint

| Field | Value |
|---|---|
| Severity | P2 |
| Area | map performance / read surface |
| Slice | P2 |
| Viewports | 1440×900 |
| Modes | dark |
| States | home → query, query → clear |
| Evidence | `2026-12-14_04-51-57/interaction-p2.json`, `2026-12-14_04-54-46/panel-diagnosis.json` |
| Reproduces | 1/1 interaction run; 1/2 diagnosis rounds |

**Observed:** The first query paints one 117–133 ms frame. Clearing it painted
112 ms in one run and 12–17 ms in another.

**Expected:** the first answer appears without a frame over 50 ms.

**Measurement:** interaction run longest 116.7 ms (LoAF 112 ms, no scripts).
Diagnosis baseline 133.3 ms with LoAFs of 50.6 and 126 ms; with no backdrop the
first query is 62.5 ms (LoAF 63.1) and the second is 37.6 ms. Query clear is
≤ 16.7 ms with the blur in the diagnosis, 112.5 ms in the interaction run.

**Repair direction:** fix the panel blur first (A-001). Re-measure; the remaining
~40 ms only affects the first answer mount and belongs to P4 if it stays over
50 ms. Do not add a loading path or a debounce to hide it.

### A-006 — Theme choice leaves the menu open

| Field | Value |
|---|---|
| Severity | P3 |
| Area | shell |
| Slice | P3 |
| Viewports | 1440×900 |
| Modes | dark → light |
| States | Menu open |
| Evidence | `2026-12-14_05-08-58/clarity-p3.json`; `Controller.tsx` theme item |
| Reproduces | 2/2 menu uses |

**Observed:** Choosing Light mode or Dark mode leaves the menu open. Every other
menu item closes it. The open menu's scrim then sits over the Menu button, so a
second click on Menu does nothing.

**Expected:** choosing a theme closes the menu, like choosing a page or Import.

**Measurement:** visual and DOM review; the menu remains expanded after the
click, and `.fld-menu-scrim` intercepts the next Menu click.

**Repair direction:** call `onMenuOpen(false)` in the theme item's `onClick`,
matching the other items. One line; no layout change.

### A-007 — Real assets claim fixture provenance

| Field | Value |
|---|---|
| Severity | P1 |
| Area | read surface |
| Slice | P4 |
| Viewports | 1440×900 |
| Modes | dark |
| States | asset detail from an answer evidence row and from a Library tile |
| Evidence | `2026-12-14_05-25-00/read-surfaces-p4.json` (`honesty`), `screenshots/read-surfaces/detail-*.png` |
| Reproduces | 2/2 entry points; every real asset |

**Observed:** A real library asset shows `Synthetic fixture` in the top bar and
`SYNTHETIC` beside Agent reading, plus `Local fixture`, `vision-agent (fixture)`,
`assoc-prompt v0.4`, "Values are invented for the fixture. No provider was
called." and, for fonts, "Synthetic specimen sheet".

**Expected:** a real asset shows only the provenance that exists: its sidecar
sources, license, measured facts and the actual analyzer that produced the
reading. Fixture wording appears only when fixture data is loaded, which a
packaged build must never do.

**Measurement:** six false strings on Abril Fatface and Man of Sorrows. The
honesty check proves the content itself is real: 6/6 evidence labels and 24/24
sampled tile labels match the sidecar exactly.

**Repair direction:** drive the chip, the Agent reading badge, the provenance
list and the preview hint from the asset's real record (source count, analyzer
name and version from the sidecar) and delete the unconditional fixture copy in
`AssetDetail.tsx`. Extend the P4 honesty assertion to fail on any fixture string
in a real-library run, then re-shoot both detail entry points.

### A-008 — Tertiary text misses AA

| Field | Value |
|---|---|
| Severity | P2 |
| Area | read surface |
| Slice | P4 |
| Viewports | 1440×900 |
| Modes | dark, light (light sampled on Library) |
| States | home, answer (strong/nothing/near-miss), detail, Library, Clusters, Upload, Approve, Audit, Settings |
| Evidence | `2026-12-14_05-25-00/surfaces.json`, `read-surfaces-p4.json` |
| Reproduces | 13/13 recorded surfaces |

**Observed:** Secondary metadata at 10–12 px is hard to read: counts, evidence
reasons, chip counts, fact keys and values, helper text, audit keys, filter
labels and tile initials all use `--ink-3`.

**Expected:** small text meets WCAG AA 4.5:1 against its actual surface.

**Measurement:** `--ink-3` is `#6e6c78` on dark surfaces (3.57–3.91:1) and
`#77757f` on light (3.67–3.69:1). Measured failures include answer counts 3.80,
evidence reasons 3.80, chip counts 3.80, detail facts 3.80, Settings status
3.60, Audit keys 3.60, Approve filters 3.57, tile initials without a thumbnail
3.57 dark / 3.67 light. The only 1.61 run is the decorative `aria-hidden` bar
slash, which is exempt.

**Repair direction:** land A-008 in the default theme, not only behind high
contrast. Raise `--ink-3` until it clears 4.5:1 on both `--surface` and `--bg`
(a neutral around `#8a8894` dark / `#6a6973` light is the starting point), or
move the 10–12 px runs to `--ink-2`. Keep `--ink-3` for decoration if the
hierarchy needs it. Re-run the same contrast pass and confirm the failure count
drops to the decorative exemptions.

### A-009 — Near-miss labels leak enum slugs

| Field | Value |
|---|---|
| Severity | P3 |
| Area | read surface |
| Slice | P4 |
| Viewports | 1440×900 |
| Modes | dark |
| States | two-anchor query (`font sans`), near-miss list expanded |
| Evidence | `2026-12-14_05-25-00/read-surfaces-p4.json` (`twoSlotNear`), `screenshots/read-surfaces/answer-near-twoslot-dark.png` |
| Reproduces | 3/3 near-miss rows; every two-anchor query |

**Observed:** "Looks close, but is serif_didone, not grotesque." and
`actual: "no value"` for every row.

**Expected:** "Looks close, but is Didone, not grotesque." and a real actual
value, matching the client engine's output.

**Measurement:** `POST /api/v1/query {"query":"font sans"}` returns raw slugs
for 3/3 rows and `actual` "no value" for 3/3. The client engine returns
`didone`, `humanist sans` and `display` for the same query. `engine.py` line 468
calls the module-level `make_near_misses`; the class method above it resolves
labels through `value_label`.

**Repair direction:** call the class method (`self.make_near_misses`) and delete
the module-level duplicate, or make the duplicate resolve labels. Add a sidecar
test for a two-anchor query that asserts no `_` in `reason` and a non-"no value"
`actual`. Re-run P4 and compare the screenshot.

### A-010 — Escape loses keyboard position

| Field | Value |
|---|---|
| Severity | P3 |
| Area | read surface |
| Slice | P4 |
| Viewports | 1440×900 |
| Modes | dark |
| States | detail from answer evidence, detail from Library tile |
| Evidence | `2026-12-14_05-25-00/read-surfaces-p4.json` (`evidenceDetail`, `libraryDetail`) |
| Reproduces | 2/2 entry points |

**Observed:** Opening detail focuses `.asset-close`; pressing Escape closes the
detail and leaves `document.activeElement` on `BODY`.

**Expected:** focus returns to the row or tile that opened the detail, or to the
panel heading when that row no longer exists.

**Measurement:** `focusOnOpen` is `.asset-close` in both cases;
`focusAfterClose.isBody` is true in both. Tab order inside the panel is
otherwise correct and visible.

**Repair direction:** record the trigger element (or its asset id) before open
and restore it on close; fall back to the panel title/search input if the
trigger was unmounted, as it is for an answer evidence row after the sheet
closes.

### A-011 — High contrast is unreachable

| Field | Value |
|---|---|
| Severity | P3 |
| Area | read surface / modes |
| Slice | P4 |
| Viewports | 1440×900 |
| Modes | dark (control absent in both) |
| States | Settings |
| Evidence | `2026-12-14_05-25-00/read-surfaces-p4.json` (`settings`), `tokens.css` `[data-contrast='high']` |
| Reproduces | every Settings visit |

**Observed:** Settings lists eight sections and zero contrast controls, while
`settings.highContrast` and `data-contrast` tokens exist.

**Expected:** a user can turn on the accessible mode that the app already ships,
or the dead setting is removed.

**Measurement:** `contrastControls` 0, `themeControls` 0. The high-contrast
tokens raise `--ink-3` to `#a6a4ae` dark and `#4b4a52` light (7.7–8.0:1), which
would clear A-008 when enabled.

**Repair direction:** add a labelled toggle (Map appearance or a new
Accessibility section) bound to `settings.highContrast`, and verify
`documentElement.dataset.contrast` flips and the contrast pass improves. Fix
A-008 in the default theme regardless; the toggle is an option, not the fix.

### A-012 — The answer sheet runs past its dock

| Field | Value |
|---|---|
| Severity | P2 |
| Area | matrix / read surface |
| Slice | P5 |
| Viewports | 900×700, 1024×768, 1280×720, 1366×600 |
| Modes | dark, light, high contrast (identical) |
| States | answer open on a strong query |
| Evidence | `2026-12-14_06-12-07/matrix-p5.json` (`answerClip`, `answerCut`), `screenshots/matrix/*/query.png` |
| Reproduces | 12/12 captures at the four shapes |

**Observed:** the answer card is content-sized at 517 px; the dock is shorter on
every shape below 1440×900, both ancestors clip, and the card body has nothing
to scroll, so the tail is unreachable.

**Expected:** the card fits the dock and the body scrolls when it does not,
so the runner-up receipt and the refine chips are always reachable.

**Measurement:** hidden by 24 px at 1024×768, 46 px at 1280×720, 59 px at
900×700 (runner-up footer only), 127 px at 1366×600 (one evidence row 29 px,
three chips 63 px, footer 127 px). Zero at 1440×900, 1920×1080, 2560×1080,
1080×1920, 1200×1200.

**Repair direction:** give the dock a definite height and let `.ans-card` fill
it (`height: 100%` against a real height, `min-height: 0`), so `.ans-body`
becomes the only scroller; pin `.ans-runner` and the chips below it. Verify at
1366×600 that the last evidence row scrolls into view and the chips never clip.

### A-013 — The first click after a page swap is lost

| Field | Value |
|---|---|
| Severity | P2 |
| Area | matrix / interaction |
| Slice | P5 |
| Viewports | all 9 matrix shapes |
| Modes | dark |
| States | Library right after the page swap |
| Evidence | `2026-12-14_06-12-07/matrix-p5.json` (`firstClick`, `settleTransition`), capture-phase click trace |
| Reproduces | 9/9 shapes |

**Observed:** the first 2–3 clicks on a tile that is visible and topmost are
delivered to `<html>` instead of the tile.

**Expected:** a click on a visible control acts, or the surface is explicitly
busy until it does.

**Measurement:** first landed click 653–898 ms after the page appears; 3–4
attempts, 2–3 lost. `document.startViewTransition` animations run 523–592 ms and
start after the page is already visible. A capture-phase listener records
`click` with `target = html` for every lost attempt.

**Repair direction:** stop routing input through a document view transition.
Prefer an element-level FLIP/CSS transition for the window/map morph, or skip
the transition when a pointer arrives (`transition.skipTransition()` on
`pointerdown`). If `startViewTransition` stays, start it with the state change
rather than after content settles, and keep it under ~200 ms.

### A-014 — Reduced motion is honoured once, then overridden

| Field | Value |
|---|---|
| Severity | P3 |
| Area | matrix / motion |
| Slice | P5 |
| Viewports | 1440×900 |
| Modes | dark |
| States | fresh install, after the settings save, later OS change |
| Evidence | `2026-12-14_06-12-07/matrix-p5.json` (`reducedMotion`) |
| Reproduces | every launch after the first |

**Observed:** with `prefers-reduced-motion: reduce`, a fresh install sets
`data-reduced-motion` and the scene reports reduced motion, but once storage
holds `reducedMotion: false` the media query is ignored and transitions play.

**Expected:** the OS preference applies whenever the user has not made an
explicit in-app choice.

**Measurement:** fresh — media true, dataset `true`, scene reduced, 0 animations
over 50 ms, answer rise 1e-05 s. After the save — media still true, dataset
unset, scene false. `readStoredSettings` spreads `...stored` after the
media-query default, and the persist effect writes the whole settings object on
mount.

**Repair direction:** store the user's choice separately (or as
`'system' | 'reduce' | 'no-preference'`) and resolve `system` against the media
query on load and on `change`; never persist a derived default as if it were a
choice.

### A-015 — First run: the empty corner preview covers step 03

| Field | Value |
|---|---|
| Severity | P3 |
| Area | matrix / first run |
| Slice | P5 |
| Viewports | 1440×900 |
| Modes | dark |
| States | first run, Library (empty library) |
| Evidence | `2026-12-14_06-12-07/screenshots/matrix/1440x900/dark/first-run-library.png`, `matrix-p5.json` (`firstRun.library`) |
| Reproduces | every first run at this shape |

**Observed:** the 280×180 corner preview sits over the step 03 paragraph and its
"Go to search" button; with no assets it renders as an opaque empty rectangle.

**Expected:** the first-run steps are readable without scrolling, and an empty
field does not reserve a live preview.

**Measurement:** preview 20–300 × 700–880; one control inside it
(`first-run-button` "Go to search"); page scrolls to 638 px and clears it.

**Repair direction:** hide the corner preview when the library is empty (nothing
to preview), or move the preview clear of the step column on first run; keep the
210 px bottom padding so the button stays reachable either way.

### A-016 — Settings sidebar hides under the corner preview

| Field | Value |
|---|---|
| Severity | P2 |
| Area | matrix / settings |
| Slice | P5 |
| Viewports | 900×700, 1024×768, 1280×720, 1366×600 |
| Modes | dark (identical in light and high contrast) |
| States | Settings |
| Evidence | `2026-12-14_06-26-50/matrix-p5.json` (`previewCoveredAtEnd`), `screenshots/matrix/*/settings.png` |
| Reproduces | 4/4 shapes below 1440×900 |

**Observed:** the settings sidebar is `position: sticky` inside a page that can
scroll 10 px, and the corner map preview sits over its lower items.

**Expected:** every settings destination can be reached and clicked at every
supported window size.

**Measurement:** `.fld-panel-page` is 515 px tall in a 505 px box at 900×700, so
`scrollTop = scrollHeight` moves the content 10 px. Controls still inside the
preview at maximum scroll: 2 at 1024×768 and 1280×720, 3 at 900×700 ("Export and
backup", "Local-only mode", agent status), 4 at 1366×600. Zero at 1440×900 and
larger. Every other surface clears the preview when scrolled (Library max scroll
5 011–15 360 px, first run 638 px).

**Repair direction:** stop the sidebar from pinning against a preview it cannot
scroll away from: give the settings page the same 210 px bottom padding as
`.fld-page-scroll` and let the sidebar scroll with it at short heights (or cap
the sidebar and scroll it internally). Verify each nav item can be clicked at
1366×600 without scrolling the window.

## Closed

| ID | Sev | Issue | Fixed in | Before / after |
|---|---|---|---|---|
| — | — | — | — | — |
