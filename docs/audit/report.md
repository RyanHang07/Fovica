# Fovica performance and clarity audit — report

Status: **P0-P6 complete. Report awaiting approval; no fix has started.** The
plan is [`plan.md`](plan.md), metric definitions are [`metrics.md`](metrics.md),
and ranked findings live in [`issues.md`](issues.md).

## Environment

| Field | Value |
|---|---|
| Run IDs | `2026-12-13_23-11-00`, `_23-11-43`, `_23-12-18`, `_23-12-49` (headed), `_23-14-45` |
| Date | 2026-12-13 |
| Git | `c62b5ec` + P0 working tree |
| Build | production, `vite build` + `vite preview`, `http://localhost:4173` |
| Data | real DB copy: 120 assets, 40 images, 120 layout rows, 40 CLIP vectors |
| Sidecar | `http://127.0.0.1:8765`, token `dev`, cold ready 13.0 s, health `ok` |
| Browser | Microsoft Edge (system channel), Chromium engine |
| GPU | ANGLE, NVIDIA GeForce RTX 2060 SUPER, D3D11 |
| DPR | 1 |
| Viewport | 1440×900 for P0 |
| Fixture | absent in every run; production build only |
| Console / page / network errors | 0 in every run |

The automation browser runs `requestAnimationFrame` unthrottled at ~240 Hz
(4.2 ms median), so `fps` is reported as a sanity value, not a vsync claim. The
fixed 16.7 ms p95 gate still catches hitches. The renderer is hardware D3D11,
not SwiftShader.

## Summary

| Slice | Verdict | Headline |
|---|---|---|
| P0 Runtime + harness | **Pass** | Real 120-asset library renders; harness reproduces startup, frame and screenshot evidence |
| P1 Startup + load | **Pass (app); A-004 (sidecar)** | App FCP 848 ms cold / 328 ms warm, 120 nodes 954 / 564 ms; sidecar cold start 11.5–14.5 s due to eager `torch` imports |
| P2 Map interaction | **Pass (map); A-001/A-002/A-005 (panel)** | Map p95 4.3 ms in every state; one 96–217 ms frame per hover sweep and 46–108 ms selection tail come from the panel's `backdrop-filter` repaint, not the map |
| P3 Map clarity | **Fail (A-003 P1)** | Default field is blank at every thumbnail tier: Pixi gets an empty texture, hides the dot fallback. Dot tier and query web are legible |
| P4 Read surfaces | **Mixed (A-007 P1, A-008 P2)** | Real labels everywhere, but real assets claim fixture provenance; tertiary text is 3.57–3.91:1; near-miss reasons leak enum slugs |
| P5 Viewport + mode matrix | **Mixed (A-012/A-013 P2)** | 27/27 mode combinations correct and no clipped control outside the answer sheet, but the sheet overflows its dock on four shapes and the first 2–3 clicks after a page swap are lost for 0.65–0.90 s |
| P6 Memory + long session | **Pass** | Heap settles after a 2.9 MB first-use warm-up (+2.6% from warm, +3 KB idle); DOM, textures and p95 flat over 10 laps |

## P0 — Runtime and harness

**Method.** A copy of the real DB (`audit/runtime.py`) and the real library feed
the sidecar. The app is a production build; `?audit=1` exposes the scene handle.
The harness installs paint, resource, long-task and rAF observers before boot,
runs idle/orbit/zoom/hover/select/query scenarios at 1440×900, and writes JSON
plus screenshots to `audit/artifacts/<run>/`.

**Result.** Five runs passed. Every run rendered exactly 120 nodes with 120
edges; the fixture banner never appeared; no console, page or HTTP errors were
recorded.

| Metric | Runs 1–5 | Proposed budget | Verdict |
|---|---|---|---|
| Assets response end | 368–446 ms | ≤ 1.0 s warm | pass |
| Canvas visible | 307–638 ms | ≤ 0.8 s | pass |
| First Contentful Paint | 884, 904, n/a, n/a, 936 ms | ≤ 1.0 s | pass, budget tight |
| 120th node | 601–1040 ms | ≤ 2.5 s | pass |
| First query to answer card | 573–915 ms | informational | — |
| Startup long tasks | 4 per run, 88–150 ms | flag > 50 ms | **flagged** |
| Idle p95 frame | 4.3 ms all runs | < 16.7 ms | pass |
| Orbit p95 frame | 4.3–8.4 ms | < 16.7 ms | pass |
| Zoom p95 frame | 4.3 ms | < 16.7 ms | pass |
| Hover p95 frame | 4.3–8.3 ms | < 16.7 ms | p95 pass, **one 104–229 ms frame per run** |
| Select p95 frame | 4.3–37.6 ms | < 16.7 ms | **mixed** |
| Query p95 frame | 4.3 ms | < 16.7 ms | pass |

Two runs lost the FCP entry because the observer read raced the paint entry; the
harness now reads the paint timeline directly as a fallback. That was a harness
defect, not an app defect.

**Regression checks.** `npm run build` passes, lint has warnings only, the
existing Playwright suite is **64/64**, and sidecar tests are **52/52**.

**Evidence.**
`screenshots/baseline/home-1440x900.png`,
`screenshots/baseline/query-didone-1440x900.png`,
`screenshots/baseline/detail-1440x900.png`, plus `run.json`, `startup.json`,
`interactions.json` and `console.json` in each run directory.

**P0 fixes made to enable the audit.**

- Sidecar CORS now uses the configured origin list, adds the preview origin
  `:4173`, and stops sending credentials: the token is a header, and a
  credentialed wildcard is rejected by browsers. Sidecar tests are 52/52.
- `?audit=1` exposes the read-only scene handle from a production build; normal
  packages have neither the flag nor the global.
- `audit/runtime.py` copies the DB and never touches the development library.
- The hover sweep is paced at 24 ms per move. The ~100 ms hitch survives the
  pacing, so it is not an event-flood artifact.

### Preliminary signals (not yet ranked as final issues)

1. **Hover hitch.** One 104–229 ms frame per ~6–9 s hover sweep in all five
   runs, while p95 stays at 4.3 ms and the long-task observer records nothing.
   P2 must decide whether this is app work, texture upload or automation
   scheduling; a CPU trace is required.
2. **Selection paint.** Clicking a node to open its detail took 18, 56, 65, 121
   and 167 ms to the next frame across runs. The bar is under one frame.
3. **Home contrast.** In `home-1440x900.png`, the 120 thumbnail nodes and base
   web are very dark against black; the query state is clearly legible. P3 will
   decide whether this is intended restraint or under-exposed content.

## P1 — Startup and load

**Runs.** `2026-12-13_23-25-04` (cold app load, warm reload, CPU profile);
sidecar one-shot starts measured 11.5, 12.0, 12.1, 12.1 and 14.5 s, plus the
13.0 s first launch in P0.

### App load

| Metric | Cold | Warm reload | Budget | Verdict |
|---|---|---|---|---|
| DOMContentLoaded | 128.5 ms | 317.9 ms | — | — |
| FCP | 848 ms | 328 ms | ≤ 1.0 s | pass, 15% headroom cold |
| Canvas visible | 305 ms | 370 ms | ≤ 0.8 s | pass |
| Assets response end | 353 ms | 420 ms | ≤ 1.0 s | pass |
| 120th node | 954 ms | 564 ms | ≤ 2.5 s | pass |
| First query → answer | 856 ms | — | informational | — |

The warm reload has a later DOMContentLoaded and asset start because the
preview revalidates, but paints and reaches 120 nodes sooner. Cold is the
interesting case.

### Long-task attribution

The CPU profile attributes all four cold-load long tasks. Totals are self time
inside the window, so they do not sum exactly to the task duration.

| Start | Duration | Largest self-time contributors |
|---|---|---|
| 55.9 ms | 74 ms | app bootstrap in `index` 36.9 ms; Pixi 6.2 ms; GC 6.0 ms |
| 150.6 ms | 120 ms | Pixi module init 56.1 ms; app code 20.4 ms; Pixi context/extensions 11.7 ms |
| 358.3 ms | 129 ms | `spreadNodes` 22.1 ms + `spreadInView` 21.3 ms; app code 18.2 ms; Pixi 15.9 ms; `buildNodes` 8.3 ms |
| 847.7 ms | 105 ms | Pixi render work 53.8 ms + 26.8 ms; program 7.7 ms; GC 4.0 ms |

No single application function exceeds 23 ms. The 428 ms total is spread across
module init, scene packing and the first Pixi render, which is why FCP lands at
848 ms rather than instantly. It is within budget, so this is recorded as a
watch item, not an issue.

### Bundle cost

| Asset | Raw | Gzip |
|---|---|---|
| JS total | 1,157,928 B | 332,006 B |
| CSS total | 109,497 B | 16,062 B |
| Pixi vendor | 599,847 B | 174,110 B |
| React vendor | 317,383 B | 91,024 B |

38 font faces are loaded by the first screen. Fonts total 1.70 MB in `dist`, but
that is copy cost, not measured network cost. No bundle-size issue is raised.

### Sidecar cold start — A-004

The sidecar is not inside the app budgets because this harness pre-starts it,
but the packaged app opens its window immediately and shows the loading state
until the sidecar answers. Measured start-to-ready is **11.5–14.5 s** on repeat,
against the N1 claim of under 1 s.

`python -X importtime` explains 11.84 s of the first launch:

| Import | Cumulative |
|---|---|
| `fovica.api.app` | 11,840 ms |
| `fovica.api.ingest` → `fovica.library` | 11,243 ms |
| `fovica.library` → `fovica.ingest.common` | 11,206 ms |
| package init triggers `fovica.ingest.image` | 11,131 ms |
| `fovica.embeddings` (torch + transformers) | 10,980 ms |
| `transformers` | 4,423 ms |
| `torch` | 1,926 ms |

`fovica/ingest/__init__.py` eagerly imports image/font/pdf/url. Importing
`fovica.ingest.common` executes that package init, which loads the image
pipeline and therefore CLIP. The lazy imports inside `library.py` never get a
chance to stay lazy. See [`issues.md`](issues.md) A-004 for the repair
direction.

### Budget decision

Keep the proposed budgets: FCP ≤ 1.0 s, canvas ≤ 0.8 s, assets ≤ 1.0 s, 120
nodes ≤ 2.5 s. Cold sidecar readiness is tracked separately and is the one P1
failure.

## P2 — Map interaction

**Runs.** `2026-12-14_04-51-57` (full interaction sweep, CPU profile of hover and
selection); `2026-12-14_04-53-57` (hover diagnosis, two rounds);
`2026-12-14_04-54-46` (query and selection diagnosis, two rounds). Viewport
1440×900, dark, real 120-asset library, hardware D3D11.

### Frame budget

Every scenario was sampled once, in one warm page. `p95 < 16.7 ms` is the fixed
bar; `longest` is the worst frame in the scenario.

| Scenario | Frames | p50 | p95 | p99 | Longest | Unique finding |
|---|---|---|---|---|---|---|
| Idle | 725 | 4.2 | 4.3 | 4.6 | 5.1 | — |
| Orbit drag | 155 | 4.2 | 4.4 | 8.4 | 25.1 | one 25 ms frame; pointerdown 10.1 ms |
| Wheel zoom | 329 | 4.2 | 4.3 | 4.4 | 8.4 | wheel latency p95 2.0 ms |
| Hover sweep | 346 | 4.2 | 4.3 | 4.4 | **216.7** | 3 frames over 50 ms: 96, 102, 217 ms |
| Select, map only | 220 | 4.2 | 4.3 | 4.3 | 4.4 | map paint 5.0 ms |
| Select, full path | 88 | 4.2 | 4.3 | 37.4 | 45.9 | pointerup 18.6 ms; detail visible 34.1 ms |
| Double-click focus | 221 | 4.2 | 4.3 | 4.3 | 8.3 | — |
| Fit | 229 | 4.2 | 4.3 | 4.3 | 4.3 | — |
| Edge hover | 127 | 4.2 | 4.3 | 4.3 | 4.3 | tooltip visible, no hitch |
| Edge pin | 125 | 4.2 | 4.3 | 4.4 | 8.3 | — |
| Query lens | 450 | 4.2 | 4.3 | 8.3 | **116.7** | one 117 ms frame on first paint |
| Query clear | 194 | 4.2 | 4.3 | 12.5 | **112.5** | one 112 ms frame |

The map itself is inside budget in every state: p95 is 4.3 ms across idle, orbit,
zoom, hover, selection, focus, Fit, edge hover and pin. The failures are one-off
frames, not sustained slowdown.

### Hover hitch — A-001

Long Animation Frames name the shape of each hitch: duration 96–218 ms,
**blocking duration 0, zero script entries**, `renderStart` within 1.5 ms of the
end, and no Event Timing entry over 16 ms for the moves. A 217 ms frame that
contains no JS and no style/layout is time spent before rendering starts, not
application work.

The CPU profile agrees. Across the 1.9 s sweep, 1.06 s of 3.0 k samples are idle,
the largest app functions are `render` 39 ms and `rebuildSpatialIndex` 38 ms
total (not per frame), and no sample block approaches 100 ms.

A two-round variant test isolates the source:

| Variant | Longest frame | Frames over 50 ms | p95 |
|---|---|---|---|
| Baseline | 204.1 ms | 1 of 2 sweeps | 4.3 ms |
| React hover callback stubbed (`scene-only`) | 8.4 ms | 0 | 4.3 ms |
| Panel `backdrop-filter: none` | 8.4 ms | 0 | 4.3 ms |
| Panel hidden | 4.3 ms | 0 | 4.3 ms |

Stubbing only the React hover callback removes the hitch while the Pixi
highlight still runs; removing only the panel's blur also removes it while the
React update still runs. The cost is the re-raster of the right-hand panel's
`backdrop-filter: blur(18px) saturate(1.15)` layer (`field.css` `.fld-panel`)
whenever hover state repaints the panel. The mode is `dark`; both variants were
measured in the same warm page, two sweeps each.

### Selection paint — A-002

The map half is clear: driving `setHighlight` directly paints in **5.0 ms**.
The full pointer path takes 18.6 ms from pointerup to the next frame and 34.1 ms
to the detail panel becoming visible, with one 45.9 ms frame. The diagnosis run
shows the tail is the same panel surface:

| Variant | Round | Longest | p99 | Detail visible |
|---|---|---|---|---|
| Baseline | 1 | 108.3 ms | 50.0 | 64.3 ms |
| Baseline | 2 | 8.3 ms | 4.4 | 24.2 ms |
| No backdrop | 1 | 12.6 ms | 4.4 | 26.8 ms |
| No backdrop | 2 | 8.3 ms | 4.3 | 25.5 ms |

Roughly 16 ms of React commit remains (pointerup processing 16.2 ms), which is
one frame. The extra 40–80 ms is the blur repaint. A-002 is therefore the
selection instance of the same panel cost, with a small React component.

### Query lens — A-005

First query paint reaches 133 ms in the diagnosis run (two LoAFs, 51 and 126 ms)
and 117 ms in the interaction run. Removing the backdrop cuts it to 63 ms once,
but 38 ms remains in the second round; query clear is 12–17 ms with the blur and
12.5 ms without. So the panel blur is most of the first-query stall, and the
remaining ~40 ms is first-use work for the answer card. No sustained frame cost
follows the first paint.

### Cleared signals

- Orbit, wheel zoom, Fit, double-click focus, edge hover and edge pin are all
  inside budget; the 25 ms orbit frame and 8 ms outliers are single frames.
- Pointer latency for hover moves never exceeded 16 ms in Event Timing.
- No long task over 50 ms was recorded in any P2 scenario, consistent with the
  LoAF result that the hitches are paint, not script.
- No console, page or HTTP errors occurred.

### Screenshot index

`home-1440x900.png`, `select-map-1440x900.png`, `select-ui-1440x900.png`,
`focus-1440x900.png`, `edge-hover-1440x900.png`, `edge-pin-1440x900.png`,
`query-didone-1440x900.png`.

## P3 — Map clarity

**Run.** `2026-12-14_05-08-58`; production build, 1440×900, real 120-asset
library, dark and light. Screenshots at the library (0.25), fitted region
(1.03), region (0.9) and asset (2.2) tiers, plus selection, query, base-edge
3× and a forced dot-fallback diagnostic. Pixel statistics come from
[`audit/luminance.py`](../../audit/luminance.py) over the exposed map area
(x 0.02–0.55, y 0.12–0.90).

### Result: the default field is blank — A-003

The app lands at zoom 1.03, the region tier, where all 120 nodes should carry a
thumbnail. Instead the map area reads as black with a faint wireframe:

| State | Mean | p99 | Pixels > 200 | Read |
|---|---|---|---|---|
| Home, region tier, dark | 8.34 | 20.86 | 0 | no marks |
| Home, forced dot fallback | 10.20 | **126.50** | 0 | 120 dots visible |
| Home, base edges 3× | 8.76 | 43.00 | 0 | web visible, still no nodes |
| Region tier 0.9 | 8.06 | 20.22 | 0 | no marks |
| Asset tier 2.2 | 9.04 | 14.36 | 0 | only a hull edge |
| Query lens | 9.76 | 91.24 | 0 | lit web readable |
| Home, light | 240.23 | 243.07 | 99.99% bright | no marks either |

The forced-dot diagnostic is the control: setting `thumbReady` false on every
node makes the same frame legible, so the scene, camera and edges are fine and
the thumbnail path is the failure.

**Cause.** Sprite inspection at home returns `thumbReady: true` with
`node.thumb.texture` equal to Pixi's 1×1 `EMPTY` texture. The sidecar serves
`/api/v1/thumbnails/<id>` with no extension and `application/octet-stream`;
Python's `mimetypes` on this Windows install has no `.webp` mapping and the
stored previews are WebP. The panel's `<img>` tags sniff the bytes and render
correctly, so the mosaic hides the bug. Pixi resolves an empty texture rather
than rejecting; the scene marks the node ready and hides its dot. The result is
a node that exists, counts as a thumbnail and draws nothing at any zoom above
0.4.

This also explains the P0 note that the home field “reads near-black”. It was
never a contrast setting; the nodes were not drawn. A-003 is raised to **P1**
because the primary surface of the product is empty on arrival.

### What is legible

- **Library tier (0.25, dots):** the 120 dots and the cloud shape read clearly.
  Structure, lobes and the base web are visible.
- **Query lens:** 19 lit references, purple neighbourhood edges and the hull are
  a clear first read; the answer card count (19) matches `lit`. Glow discipline
  holds: nothing glows at rest.
- **Base-edge brightness:** the N10 slider works. At 3× the dark base web's p99
  rises from 20.9 to 43.0 without touching the signal colour. It cannot
  substitute for missing nodes.
- **Light mode:** the same blank field, with a very faint wireframe on near-white
  (mean 240). The empty-texture failure is theme-independent.
- **Failed previews:** not reproducible. All 120 assets have a thumbnail URL;
  the defect is transport/decode, not missing files.

Labels, hover rings and thumbnail legibility at close range cannot be judged
until A-003 is fixed. Edge tooltips were verified in P2.

### Screenshot index

`home-region-dark.png`, `home-dots-fallback-dark.png`,
`home-region-dark-edges-3x.png`, `library-dots-dark.png`,
`region-thumbs-dark.png`, `asset-tier-dark.png`,
`selection-asset-dark.png`, `query-didone-dark.png`, `home-region-light.png`,
`asset-tier-light.png`, plus `luminance.json`.

### Shell note — A-006

Choosing Light or Dark mode from the menu leaves the menu open, unlike every
other item. The open scrim then covers the Menu button, so the next Menu click
is swallowed. Recorded as P3 polish; no layout or contrast effect.

## P4 — Read surfaces

**Run.** `2026-12-14_05-25-00`, 19.2 s, production preview, real 120-asset
library (40 image / 40 font / 20 PDF / 20 web), sidecar authoritative, zero
console, page or HTTP errors. Earlier P4 attempts are superseded: the contrast
pass now skips occluded and off-screen text, and the near-miss probe uses a
two-anchor query.

**Method.** `app/audit/read-surfaces.spec.ts` visits Search, the answer sheet
(strong, nothing, two-anchor near-miss), asset detail from the answer and from a
Library tile, Library in both themes, Clusters, Upload, Approve, Audit and
Settings in dark. Each surface records a screenshot, per-frame trace, container
scroll reach, horizontal overflow, WCAG contrast for every visible text run and
a clipping pass. It then traces Tab order from an in-panel anchor, closes detail
with Escape and compares evidence/tile labels against the sidecar.

### Contrast — A-008

After the occlusion fix the count is honest: the first pass counted 122 of 137
runs at home because clipped tile initials were graded under their loaded
images. A sample point must now belong to the text element (or an ancestor that
let the pointer through), so a loaded thumbnail, the answer sheet or a sticky
header removes the run. Home falls to 17 runs and 2 failures; Library to 15 and
2. The remaining failures are real:

| Surface | Runs | Under AA | Worst real examples |
|---|---|---|---|
| Search home, dark | 17 | 2 | `.fld-status-grade` 3.60 (11 px), `.fld-panel-sub` 3.60 (11 px) |
| Answer, strong | 29 | 15 | counts 3.80, evidence reason 3.80, chip count 10 px 3.80, runner label 3.70 |
| Answer, nothing | 25 | 13 | the same tertiary runs |
| Answer, near-miss open | 34 | 16 | the same plus `.ans-near-reason` 3.80 |
| Detail from answer | 29 | 20 | kicker 3.80, `dt` 12 px 3.80, fact key/value 3.80, section title 3.80 |
| Detail from Library | 31 | 20 | the same; the `/` divider is 1.61 but `aria-hidden` and decorative |
| Library, dark / light | 15 / 17 | 2 / 4 | count 3.60 / 3.69; tiles with no thumbnail 3.57 / 3.67 |
| Clusters | 6 | 5 | four thumb-less tile initials 3.57, cluster count 3.60 |
| Upload | 9 | 3 | supported-formats line 3.60, empty hint 3.60 |
| Approve | 12 | 9 | filter labels 3.57, batch count 3.80, empty copy 3.60 |
| Audit | 24 | 13 | `dt` keys 3.60, muted empty rows 3.60 |
| Settings | 19 | 4 | sidebar status 3.60, helper text 3.80, local-only note 3.91 |
| Settings / appearance | 9 | 5 | slider ends 3.80, helper 3.80, fineprint 3.80 |

Every genuine failure is the same token: `--ink-3`, `#6e6c78` on the dark
surface (3.57–3.91) and `#77757f` on the light surface (3.67–3.69), used at
10–12 px for secondary and tertiary text. The bar is 4.5:1; 3.0:1 applies only
to large text. The single 1.61 run is the decorative bar slash, which is
`aria-hidden="true"` and not text a user must read. Thumb-less tile initials are
`aria-hidden` too, but they are the only visible content of that tile, so their
3.57 is graded.

### Structure, scroll and focus

- **No clipping that loses data.** The mosaic's 154–195 px horizontal loss is
  the single-line ellipsis on a hover-only label, and the full name is in both
  `title` and `aria-label`. The rest is decorative: the specimen glyph is
  clipped by design (26 px), and the tile buttons report 4 px because the image
  is scaled 1.001 inside a rounded box.
- **One small layout overflow:** `.asset-zoom-controls` is a 32 px box whose
  content is 39 px tall (7 px clipped). Visible in the detail screenshot as a
  slightly cropped zoom chip; cosmetic.
- **Scroll reaches the end.** Library goes 0 → 7688 px (its exact maximum) and
  a 600 px wheel scrolls back to 7088. No page scrolls the document body, and
  no takeover page overflows horizontally.
- **Tab order holds.** Eight to twelve Tab presses from the first nav tab stay
  inside the panel, every focus target is visible, and focus never escapes to
  the browser chrome on Search, Library or Approve.
- **Focus is lost on close — A-010.** Opening detail from an evidence row or a
  Library tile correctly focuses `.asset-close` ("Back to references"). Escape
  closes the detail but leaves `document.activeElement` on `BODY` from both
  entry points, so the keyboard user restarts at the top of the document.

### Real-data honesty — A-007

Evidence labels (6 per answer) and tile labels (24 sampled) all match the
sidecar's real labels; zero invented names. The defect is provenance in the
detail view. A real asset (Abril Fatface, Man of Sorrows) shows:

| Location | Text |
|---|---|
| Top bar | `Synthetic fixture` chip |
| Agent reading | `SYNTHETIC` chip, `vision-agent (fixture)` |
| Provenance list | `Local fixture`, `assoc-prompt v0.4` |
| Provenance note | "Values are invented for the fixture. No provider was called." |
| Preview hint | "Synthetic specimen sheet" |
| Meta chips | `Synthetic`, `Synthetic fixture` |

This directly contradicts the library it is attached to and the product's
citation promise. It is the highest-impact P4 finding and reads as a fixture
leak even though no fixture rows are loaded.

### Near-miss labels — A-009

A two-anchor query (`font sans`) answers with `12 references / 1 origins`, a
`3 looked close but miss an anchor` toggle and three real rows. The reasons
render raw enum slugs:

```
Abril Fatface   Looks close, but is serif_didone, not grotesque.
Anek Latin      Looks close, but is sans_humanist, not grotesque.
Anton           Looks close, but is display, not grotesque.
```

`POST /api/v1/query` also returns `actual: "no value"` for all three. The cause
is server-side: `engine.py` calls the module-level `make_near_misses` (line 468)
instead of the class method above it. The module copy lowercases the raw value
and forces `actual` to `"no value"`; the class copy resolves labels. The client
engine produces `didone`, `humanist sans` and `display` for the same query, but
`MapState` treats the sidecar as authoritative, so the raw text wins.

### Modes and settings

Settings exposes eight sections and no contrast or theme control. `highContrast`
exists in state and `tokens.css` raises `--ink-3` to 7.7–8.0:1, but no control
sets it (`0` matches), so the accessible mode is unreachable (A-011). Theme is
only in the header Menu, which still leaves itself open after a choice (A-006).

### Frame traces

Steady surfaces hold p95 4.3 ms. Transition traces repeat the P2 pattern rather
than adding a new one: answer mount p99 29.2 / max 133.4 ms, detail open p99
45.8 / max 104.2 ms, Library swap p95 12.6 / p99 74.9 / max 120.8 ms. They are
attributed to A-001/A-002/A-005; P4 adds no issue.

**Cleared.** Library scroll and wheel; in-panel Tab order; source popover not
clipped (1 row, `overflow-y:auto`, static text so no focusable rows is correct);
cluster-name ask updates the draft and status; Upload and Approve empty states
render; Settings' eight sections; Escape from a takeover page returns to Search
("References"); edge brightness 100% → 110%; no body scroll or horizontal
overflow on any surface.

**Evidence.** `audit/artifacts/2026-12-14_05-25-00/read-surfaces-p4.json`,
`surfaces.json`, `console.json` and `screenshots/read-surfaces/` (search home,
answer strong/nothing/near-miss, detail from answer and Library, Library light,
Clusters, Upload, Approve, Audit, Settings, appearance).

## P5 — Viewport and mode matrix

**Run.** `2026-12-14_06-26-50`, production preview, real sidecar, 120 assets and
120 edges, 99 captures in 2.4 min, 0 console, page or HTTP errors.

Nine window shapes (`900×700`, `1024×768`, `1280×720`, `1366×600`, `1440×900`,
`1920×1080`, `2560×1080`, `1080×1920`, `1200×1200`) × three modes (dark, light,
high contrast). Home, answer and Library are captured in every combination;
detail and Settings once per shape in dark, because they share the window.

### What holds at every shape

| Check | Result |
|---|---|
| Theme and contrast applied | 27/27 combinations match the requested `data-theme` / `data-contrast` |
| Panel inside the viewport | 9/9; width 432 (900×700), 574 (1366×600), 605 (1440×900), 720 (1920×1080 and 2560×1080), 518 (1080×1920) |
| Document scroll / horizontal overflow | none, any shape or mode |
| Library reaches its last row | max scroll 5 011–15 360 px; 0 controls remain under the corner preview at max scroll |
| First run: empty-library page | "Go to search" starts under the preview but scrolls clear (max 638 px) |
| Field spread | all 120 marks distinct at every shape; nearest pair 15.0–32.9 px |

Settings is the exception: its sticky sidebar keeps items under the preview no
matter how far the page scrolls (A-016).

Fit is height-bound: the field spans 709×713 px at both 1920×1080 and
2560×1080, so the extra 640 px of width stays empty. Occupied fraction of the
map box runs from 24.4% (1920×1080) down to 7.3% (1080×1920). Nothing is
cropped and no two marks merge, so this is a composition note, not a defect.

### P5-1 — The answer sheet runs past its dock

`answerClip` measures the lowest receipt against the dock's bottom edge, since
both `.fld-panel` and `.ans-card` are `overflow: hidden` and `.ans-body` has
nothing to scroll (its `scrollHeight` equals its `clientHeight`).

| Shape | Hidden |
|---|---|
| 1024×768 | runner-up footer, 24 px |
| 1280×720 | runner-up footer, 46 px |
| 900×700 | runner-up footer, 59 px |
| 1366×600 | last evidence row 29 px, all three refine chips 63 px, runner-up footer 127 px |
| 1440×900 and larger | none |

The card is content-sized at 517 px; only its header and body share the dock's
flex height, and the runner-up footer is pushed out. At 1366×600 the loss is
functional: the chips are the only in-place way to narrow the query. The
"runner-up / no runner-up" line is the honesty receipt for why a second cluster
was not chosen, and it is invisible on the four most common laptop shapes.
Reported as **A-012**.

### P5-2 — The first click after a page swap is lost

Measured by clicking the topmost tile clear of the corner preview as soon as the
Library page is visible and repeating until the detail opens.

| Shape | First landed click | Attempts | Lost |
|---|---|---|---|
| 1200×1200 | 653 ms | 3 | 2 |
| 1024×768 | 655 ms | 3 | 2 |
| 1080×1920 | 655 ms | 3 | 2 |
| 1366×600 | 657 ms | 3 | 2 |
| 900×700 | 673 ms | 3 | 2 |
| 1920×1080 | 703 ms | 3 | 2 |
| 1280×720 | 868 ms | 4 | 3 |
| 1440×900 | 871 ms | 4 | 3 |
| 2560×1080 | 898 ms | 4 | 3 |

A capture-phase listener shows the event does fire, but its target is `<html>`
rather than the tile. While `document.startViewTransition` is pending or
playing, Chromium retargets pointer input to the document element, so the click
is discarded. The transition itself lasts 523–592 ms at every shape, and it
starts after the new page is already visible, which is why a surface that looks
ready ignores the first 2–3 clicks. Reported as **A-013**.

### P5-3 — Reduced motion is honoured once, then overridden

| State | Media query | `data-reduced-motion` | Scene | Answer rise |
|---|---|---|---|---|
| Fresh install, OS reduce | true | `true` | reduced | 1e-05 s |
| After the app saved its defaults | true | unset | animating | runs |

`readStoredSettings` spreads stored settings after the media-query default, and
the persist effect writes the whole settings object on mount. The OS preference
is therefore copied into storage on first launch and never re-read; enabling
reduce-motion later changes nothing, and no animation check catches it because
there is no stored "unset" state. Reported as **A-014**.

### P5-4 — First run: the empty corner preview covers step 03

At 1440×900 the first-run Library page places the "Go to search" button at the
exact spot of the 280×180 map preview. The preview holds an empty field, so it
is an opaque black rectangle with a border over the third step's copy and its
call to action; the button is reachable only after scrolling 638 px. Reported as
**A-015**.

### P5-5 — Settings sidebar keeps items under the preview

| Shape | Controls under the preview at max scroll |
|---|---|
| 1024×768 | 2 |
| 1280×720 | 2 |
| 900×700 | 3 |
| 1366×600 | 4 |
| 1440×900 and larger | 0 |

At 900×700 the page scroller (`.fld-panel-page`) has 10 px of range, and the
sidebar is `position: sticky`, so `scrollTop = scrollHeight` moves it 10 px and
leaves "Export and backup", "Local-only mode" and the agent-status button inside
the preview's rectangle (20–300 × 500–680). This is the only surface where the
preview is not scrollable clear. Reported as **A-016**.

### Modes

High contrast is still seeded through stored settings because no control sets it
(A-011); the matrix verifies the tokens, not a reachable mode, and every
high-contrast capture is labelled token-only. Light mode reproduces A-003: the
field is a faint wireframe with no dot or thumbnail reading at fit.

**Cleared by P5.** No clipped interactive control outside the answer sheet, no
zero-size control, no clipped text run at any shape, no body scroll, no
horizontal overflow, no fixture rows, no console errors, corner preview always
scrollable clear, skip link visible on focus, first run honest about the empty
library.

**Evidence.** `audit/artifacts/2026-12-14_06-26-50/matrix-p5.json`,
`console.json` and `screenshots/matrix/` (99 images, one per shape, mode and
state).

## P6 — Memory and long session

**Run.** `2026-12-14_06-22-07`, production preview, real sidecar. Ten laps of:
one query, open an evidence row and close it, orbit plus 10 wheel steps, switch
to Library, open and close a tile, return to Search — then 45 s idle with the
field live. Heap is read after `HeapProfiler.collectGarbage`, frames from a
2.5 s sample at each checkpoint.

| Checkpoint | Heap | DOM | Textures | p95 | p99 | Nodes / edges / thumbs |
|---|---|---|---|---|---|---|
| baseline | 10.8 MB | 553 | 4 | 4.3 | 4.3 | 120 / 120 / 120 |
| lap 5 | 13.3 MB | 553 | 13 | 4.3 | 4.3 | 120 / 120 / 120 |
| lap 10 | 13.6 MB | 553 | 13 | 4.3 | 4.3 | 120 / 120 / 120 |
| idle 45 s | 13.6 MB | 553 | 13 | 4.3 | 4.3 | 120 / 120 / 120 |

Start-to-end heap is +25.9% (2.9 MB), all of it in the first five laps when the
answer sheet, detail and Library surfaces are created for the first time. From
the warmed session the growth is +2.6%, with zero DOM, texture and frame drift,
and the idle window adds 3 KB. Nine managed textures appear with the first
interactions and stay at 13.

**Verdict: no leak.** Growth is bounded and explained; nothing accumulates per
query, per zoom, per swap or per detail after warm-up. 10/10 laps opened both
details, and the run logged 0 console, page or HTTP errors. This closes P6
without a new issue.

**Evidence.** `audit/artifacts/2026-12-14_06-22-07/memory-p6.json`,
`console.json` and `screenshots/memory/` (baseline, after-laps, after-idle).

## Ranked issues

Full evidence and repair directions are in [`issues.md`](issues.md).

| Rank | ID | Sev | Issue | Slice |
|---|---|---|---|---|
| 1 | A-003 | P1 | Default field is blank: thumbnail textures resolve empty and hide the dot fallback | P3 |
| 2 | A-007 | P1 | Real assets claim fixture provenance ("Synthetic fixture", invented values) | P4 |
| 3 | A-004 | P1 | Cold sidecar takes 11.5–14.5 s because ingest eagerly imports CLIP | P1 |
| 4 | A-001 | P2 | Hover sweep produces 96–217 ms frames from the panel's `backdrop-filter` repaint | P2 |
| 5 | A-002 | P2 | Selection tail of 46–108 ms is the same blur repaint | P2 |
| 6 | A-005 | P2 | First query paint 117–133 ms: panel blur plus the answer card's first mount | P2 |
| 7 | A-013 | P2 | First 2–3 clicks after a page swap are retargeted to `<html>` (653–898 ms gate) | P5 |
| 8 | A-012 | P2 | Answer sheet overflows its dock on 900×700–1366×600; chips unreachable at 1366×600 | P5 |
| 9 | A-016 | P2 | Settings sidebar items stay under the corner preview at 900×700–1366×600; the page scrolls only 10 px | P5 |
| 10 | A-008 | P2 | `--ink-3` tertiary text misses AA (3.57–3.91:1 dark, 3.67–3.69:1 light) | P4 |
| 11 | A-009 | P3 | Near-miss reasons leak enum slugs; `actual` is always "no value" | P4 |
| 12 | A-014 | P3 | OS reduced-motion preference is ignored after the first settings save | P5 |
| 13 | A-010 | P3 | Escape from detail leaves focus on `BODY` | P4 |
| 14 | A-011 | P3 | High contrast ships tokens but no reachable control | P4 |
| 15 | A-006 | P3 | Choosing a theme leaves the menu open, whose scrim then covers Menu | P3 |
| 16 | A-015 | P3 | First run: empty corner preview covers step 03 and "Go to search" | P5 |

**Suggested fix order** (four slices, each independently re-measurable):

1. **F1 — Panel paint**: A-001, A-002, A-005. One cause: the panel's
   `backdrop-filter` re-rasterises on state change. Fix the cause, then re-run
   the P2 interaction spec; expect hover ≤ 16.7 ms and selection/query tails
   under one frame.
2. **F2 — Map legibility**: A-003 first, then re-shoot P3 and the P5 matrix.
   Serve `image/webp` and only mark `thumbReady` for a non-empty texture; the
   dot fallback then carries the empty case. Label/thumbnail judgement at close
   zoom is blocked until this lands.
3. **F3 — Answer honesty**: A-007, A-009. Real provenance and resolved near-miss
   labels; both are visible trust defects in the answer path.
4. **F4 — Interaction and layout**: A-012, A-013, A-014, A-015, A-016, A-008,
   A-010, A-011, A-006. Small independent changes; re-run P4 + P5.

A-004 (sidecar cold start) is independent and can land any time: make
`fovica/ingest/__init__.py` import `torch`/`transformers` lazily.

**Still pending, not an issue:** the N8 timed human pass needs a person; the
sidecar is not yet bundled or on `PATH` for packaged builds; the live
six-image OpenCode spike is unrun.

## Method notes and limits

- Edge is the audit browser; Tauri uses WebView2, also Chromium.
- The hardware renderer is real; headless frame timing is not vsync-limited, so
  dropped frames are counted rather than trusting the reported fps.
- The real library is 120 rows; larger-library stress is out of scope.
- The N8 timed human pass remains separate and pending.
