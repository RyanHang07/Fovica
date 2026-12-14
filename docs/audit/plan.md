# Fovica performance and clarity audit — plan

Status: **P4 complete.** No application fixes are made until the audit report is
written and approved. P5 is next.

This audit answers one question: does the built app stay smooth and legible with
the real 120-reference library? It is deliberately breadth-first. Every area is
sampled once, issues are ranked by user impact, then fixes run as small,
re-measured slices.

## Decisions already taken

| Question | Decision |
|---|---|
| Scope | Breadth-first across the map, shell and read surfaces |
| Data | Real dev DB (`%APPDATA%\com.fovica.app\fovica.db`) + real sidecar |
| Performance bar | 60 fps; **p95 frame < 16.7 ms**; flag long tasks over 50 ms |
| Clarity record | Screenshot grid plus annotated, ranked issues |
| Matrix | Full viewport set now; dark, light and high contrast |
| Sequence | Audit report first, then one fix slice per area, re-measured |

The only intentionally unmeasured item is the N8 timed human pass; it needs a
person, and the audit does not pretend to replace it.

## Ground truth runtime

- The sidecar runs on `127.0.0.1:8765`, token `dev`, against a **copy** of the
  real DB. The development DB and library are never written to.
- The front end is a **production build** served by `vite preview` on
  `127.0.0.1:4173`. Development-server timings are not used for pass/fail.
- `?audit=1` exposes the read-only `__fieldScene` handle in the production
  build. It is the only production instrumentation and is absent without the
  flag.
- The data is the real corpus: 120 assets, 40 CLIP vectors, real layout and real
  thumbnail files. No fixture rows may appear; the run fails if they do.
- Every run records: user agent, viewport, device pixel ratio, WebGL renderer,
  sidecar base and asset count. A software renderer is called out in the report
  rather than silently compared with hardware.

## Slices

Each slice produces evidence in `audit/artifacts/<run>/`, then appends ranked
findings to [`issues.md`](issues.md). A slice ends with a short summary and a
checkpoint; the next slice starts only after that checkpoint.

### P0 — Runtime and harness

**Question:** can every later number be reproduced?

- Audit DB copy + sidecar launch/stop harness.
- Production-build Playwright config with the audit viewport and product URL.
- Frame sampler, long-task observer, startup marks, console/network capture,
  screenshot writer and one JSON result per run.
- Smoke run proving: real 120 assets, no fixture, frame samples, screenshots.

**Exit:** a clean baseline run from a cold start, with artifacts.

### P1 — Startup and load

**Question:** how long until the field is usable?

- Navigation, FCP, canvas visible, first 120-node frame, first asset response,
  first input handled.
- Built JS/CSS bytes and the cost of the Pixi bundle.
- Cold sidecar start versus warm sidecar.

**Exit:** a startup table with a proposed budget, confirmed before P2.

### P2 — Map interaction

**Question:** does input stay inside the frame budget?

- Idle, orbit drag, wheel zoom, hover sweep, select, double-click focus, Fit.
- Query lens (empty → lit → clear), edge hover and pin.
- Frame-time p50/p95/p99, dropped frames, longest task, input-to-next-paint.

**Exit:** every scenario has a sample count and a pass/fail against 16.7 ms p95.

### P3 — Map clarity

**Question:** can the user read the field without guessing?

- Node tiers at home, mid and close zoom; thumbnail legibility; failed previews.
- Base-edge density, edge brightness, selection/query glow and hull priority.
- Labels, regions, occlusion and overlap in screenshots.
- Lit count versus panel count, in the same frame.

**Exit:** annotated screenshots at the full matrix; every issue has a viewport
and a zoom level.

### P4 — Read surfaces

**Question:** are the window, answer card and detail readable and responsive?

- Search answer sheet, evidence rows, near misses, source popover.
- Reference mosaic, Library, Clusters, Approve, Audit, Upload, Settings.
- Asset detail on every page.
- Contrast ratios for visible text, truncation, clipping, scroll traps,
  focus order and keyboard reachability.
- Interaction frame time while scrolling and switching pages.

**Exit:** measured contrast and screenshot evidence per surface.

### P5 — Viewport and mode matrix

**Status: complete.** Run `2026-12-14_06-26-50`, 99 captures, 0 errors.
Confirmed A-012 (answer sheet overflows its dock on four shapes), A-013 (first
click after a page swap lost for 0.65–0.90 s), A-014 (OS reduced motion ignored
after the first save), A-015 (empty corner preview covers the first-run step) and
A-016 (settings sidebar stays under that preview where the page cannot scroll).
Everything else held: no clipped control, no horizontal scroll, no clipped text,
panel inside the viewport, preview scrollable clear on every surface except
Settings, all 120 marks distinct at every shape.

**Question:** where does the layout break?

- 900×700, 1024×768, 1280×720, 1366×600, 1440×900, 1920×1080, 2560×1080,
  1080×1920, 1200×1200.
- Dark, light, high contrast; reduced motion as a behavioural check.
- Home, query, detail, Library, Clusters, Upload, Approve, Audit, Settings,
  first run, fixture banner absence.

**Exit:** a complete screenshot index; no clipped control, no horizontal
scroll, no unreadable count.

### P6 — Memory and long session

**Status: complete.** Run `2026-12-14_06-22-07`: no leak. Heap settles at
13.6 MB (+2.6% from the warmed session, +3 KB over 45 s idle), DOM constant at
553, managed textures flat at 13 after their first-use allocation, 120 nodes and
120 thumbnails throughout, p95 4.3 ms at every checkpoint. The only growth is a
2.9 MB one-time warm-up for the answer, detail and Library surfaces.

**Question:** does a working session leak or decay?

- Heap after forced GC at baseline, after 10 queries, 20 zooms, page switches
  and detail opens.
- Pixi managed textures and thumbnails after repeated data refreshes.
- Frame-time drift and DOM node count at the end of the session.

**Exit:** a before/after table and one of: no leak, bounded growth, or a ranked
leak with the retaining object.

### F1–Fn — Fix slices

One audited area per slice. Each fix slice:

1. states the issue IDs it closes;
2. makes the smallest change that closes them;
3. re-runs the same scenario and viewport;
4. records before/after numbers or paired screenshots;
5. updates the issue row to `fixed` or explains why it stays open.

No opportunistic redesign rides along with a fix. New ideas become new issues.

## Severity

| Level | Meaning |
|---|---|
| **P0** | Unusable, crashes, wrong counts, or a frame budget missed by > 2× |
| **P1** | A core promise is compromised: map unreadable, answer unreadable, interaction stalls |
| **P2** | Noticeable friction or a clear visual defect with a workaround |
| **P3** | Polish: spacing, wording, micro-contrast, rare viewport |

The report ranks by severity, then by how many states or viewports reproduce the
issue.

## Evidence layout

```
audit/
  artifacts/
    <run-id>/
      run.json              # environment, build, sidecar, timings
      startup.json
      interactions.json
      memory.json
      contrast.json
      console.json
      screenshots/
        <viewport>/<mode>/<state>.png
  .work/                    # DB copy, sidecar logs, runtime.json
```

`audit/artifacts/` and `audit/.work/` are local only and git-ignored. The
committed record is [`report.md`](report.md), [`issues.md`](issues.md) and the
key paired screenshots referenced from them.

## Report gate

The audit report must contain, for every slice: method, sample counts,
environment, result table, screenshot index and ranked issues. Only then do fix
slices begin. A fix that changes behaviour without a paired measurement is not
part of the audit.

## Risks

- Headless Edge may fall back to SwiftShader. The run records the renderer; if
  it is software, P2 is repeated headed before any budget is declared missed.
- Startup budgets are proposed from P0/P1 and must be confirmed by the user;
  only the 16.7 ms p95 frame bar is fixed in advance.
- The real library is small (120 rows). A larger library is a separate stress
  test and is not claimed by this audit.
- The app is a Tauri webview in production but this audit runs Edge. WebView2
  and Edge share the Chromium engine; the report states this explicitly.
