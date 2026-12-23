# Re-validation, 2026-12-15

Re-run of the P0–P6 audit against `15cde05` (PR #6, `audit-fixes`), using the
real 120-asset database copy, the real sidecar and a production build. Purpose:
check every claim in `docs/audit/2026-12-15-audit-fixes/README.md` and record
what still fails.

**Verdict:** all 17 findings are fixed as described. Seven of the nine audit
suites are green. `matrix.spec.ts` and `memory.spec.ts` are red, but every
failure is a stale harness assertion, not an app regression. Of the five
residual items, R1 is still open, R2 was settled as a zoom-in-only affordance,
and R3–R5 are fixed (see each section).

## Method

Same runtime as the original audit:

```powershell
python audit/runtime.py                                   # DB copy + sidecar on 8765, token dev
cd app; npm run build
npx vite preview --port 4173 --strictPort                 # production bundle
$env:FOVICA_AUDIT_NO_SERVER='1'
npx playwright test -c playwright.audit.config.ts <spec>
```

Headless Edge was used. Its rAF runs at ~240 Hz and WebGL falls back to
software, so frame *counts* and fps are not meaningful; p95, dropped frames and
longest frame are. Render hitches here are an upper bound.

| Run | Artifact |
|---|---|
| P0 baseline | `audit/artifacts/2026-12-15_17-07-36` |
| P3 clarity | `audit/artifacts/2026-12-15_17-07-59` |
| P4 read surfaces | `audit/artifacts/2026-12-15_17-08-30` |
| P5 matrix | `audit/artifacts/2026-12-15_17-10-41` |
| P6 memory | `audit/artifacts/2026-12-15_17-14-01` |
| P2 interaction | `audit/artifacts/2026-12-15_17-16-13` |

## Fixed, verified

| ID | What was checked | Result |
|---|---|---|
| A-001 | Panel blur removed; hover sweep | No style/layout cost; p95 4.4 ms, longest 229.3 ms is render-only (see R1) |
| A-002 | Selection through UI | p95 4.3 ms, longest 54.2 ms (see R1) |
| A-003 | Map luminance, dark/light | Home region p99 **127.36** / mean 10.19 (was 20.86); asset tier p99 **240.06**, 2.6% of pixels >200; light p99 **243** |
| A-004 | Sidecar cold start | **3.86 s** (was 11.5–14.5 s in P1, 39.5 s in the audit) |
| A-005 | First query | p95 4.3 ms, one 145.8 ms frame (see R1) |
| A-006 | Theme item in menu | `onMenuOpen(false)` then `onTheme()` in `Controller.tsx`; screenshot shows the menu closed |
| A-007 | Real record provenance | Detail shows "Not analyzed yet. Concepts above come from the record's tags."; no fixture chip; analysis route present |
| A-008 | Contrast | 0 failing text rows on 12 of 14 surfaces; two exceptions (R3, R4) |
| A-009 | Near-miss copy | "Looks close, but is didone / humanist sans / display." No raw slugs |
| A-010 | Focus on close | Evidence row and Library tile both regain focus after Escape |
| A-011 | High contrast control | Switch exists at Settings → Map appearance, `role="switch"`, `aria-labelledby="settings-contrast-label"`, `aria-checked` bound |
| A-012 | Answer sheet overflow | At 1366×600 card bottom 587 == dock bottom 587; `.ans-body` client 301 / scroll 428, `overflow-y: auto`; chips move 650 → 523 after body scroll |
| A-013 | First click after page swap | 1 attempt at all 9 viewports, landed 250 ms after the page appears (was 653–898 ms, 2–3 clicks lost) |
| A-014 | Reduced motion | Fresh install keeps `motion: "system"`, dataset `true`, scene reduced; saving settings does not freeze the choice |
| A-015 | Empty first run | No corner map over step 03; first-run Library screenshot clean |
| A-016 | Settings sidebar vs corner map | Sidebar capped 245 px with own scroll (441 px scrollHeight); after scrolling, last item bottom 413 vs map top 500; nothing underneath |
| A-017 | Thumbnails after library cache | 120/120 thumbnails ready by lap 5; 131 managed textures; no 1×1 blanks |

Startup at `1440×900`: FCP **896 ms**, canvas **335.9 ms**, assets **350.7 ms**,
120 nodes **953.4 ms**, 120 nodes / 120 edges, 0 console, page or HTTP errors.
Long tasks 96 / 109 / 85 / 58 ms, all in the first second.

Memory: heap 9.80 MB → 14.84 MB (lap 5) → 15.21 MB (lap 10) → 13.80 MB (idle);
DOM 553 stable; textures 5 → 131 → 132; p95 4.3 ms; 10/10 laps opened both
details; 0 errors. No leak.

## Residual findings

### R1 — Render-only hitches remain (hover 121 ms, query 63 ms, select 33 ms)

Re-run headed on the RTX 2060 SUPER (ANGLE D3D11, confirmed in the artifact's
`environment.renderer`), so this is not software WebGL:

| State | p95 | Longest | Frames > 50 ms | Was (headless) |
|---|---:|---:|---:|---:|
| Hover sweep | 4.3 | **120.8** | 3 | 229.3 |
| Selection (UI) | 4.3 | 33.3 | 0 | 54.2 |
| First query | 4.3 | **62.6** | 1 | 145.8 |
| Query clear | 4.3 | **133.3** | 1 | 145.9 |

The blur cause named in A-001/A-002/A-005 is gone and the hitch roughly halved,
but it is still real on hardware: three hover frames over 50 ms and one long
frame on query and on clear. Still render-only in LoAF (no script entries), so
the next step is a GPU-side attribution pass, not a React change. Open.

**Follow-up, 2026-12-16.** Two later headed runs on the same GPU show the long
frame is intermittent, not steady: hover longest 204.2 ms (1 frame > 50) and
12.6 ms (0 frames > 50); query 25.1 ms; clear 12.5–16.7 ms. p95 stayed at 4.3 ms
in every run. Treat R1 as a rare long frame to attribute, not a per-gesture cost.

### R2 — Edge hover is unreachable at the fitted overview

`interaction.spec.ts` throws "no edge available to hover" at fit, and a probe
confirms why:

- Zoom 1.03 (opening view): of 1,582 scan points that hit any edge, **2** are
  edge-only; 1,580 are also inside a node hit disc.
- Zoom 6.18: 109 edge-only, 60 edge+node — edges become reachable only after
  zooming in.
- Cause: node `hitRadius` is `max(12, screenRadius × 0.86)`, i.e. 15.9–42.8 px at
  fit, against screen radii 23–31 px. With `MIN_GAP = 40`, the node discs tile
  the whole web. `hitTest` is also checked before `hitEdge`.

So the edge tooltip feature works but is effectively invisible at the zoom level
where the library is read. **Decision: intended.** Edges are decoration at the
overview and explanations are a zoom-in affordance. `interaction.spec.ts` now
steps in until an edge point exists, hovers it there, then returns to fit before
the query scenarios, so the harness tests the affordance instead of asserting a
behaviour the design does not have.

### R3 — One text row misses AA on a selected card

`span.settings-radio-description` at 11 px measured **4.35:1** on
`rgb(28 23 48)` (selected Motion radio card), text "Follows the reduce motion
setting on this computer, and changes when it does." `--ink-3` clears 4.5:1 on
the page ground but not on the raised selected fill. **Fixed:** the selected
card's description now uses `--ink-2`, which measures about 5.1:1 on that fill
in both themes.

### R4 — Decorative divider is exempt but flagged

`span.asset-bar-divider` ("/") is 1.61:1, `aria-hidden`, and not text a reader
needs. **Fixed in the harness:** contrast sampling now skips any text inside an
`aria-hidden="true"` subtree, so decoration is not graded as copy. The divider
itself is unchanged.

### R5 — Zoom controls clip 7 px inside their own box

`div.asset-zoom-controls`: `clientHeight 30`, `scrollHeight 37`, vertical loss 7
px in detail. **Fixed:** `.asset-control` is `height: 100%` inside the 32 px
chip instead of a fixed 44 px, so the row now measures 30/30. The buttons were
already clipped to the same visible area, so nothing got smaller on screen.

## Harness drift (not app bugs)

| Spec | Stale assumption | Why it is now wrong |
|---|---|---|
| `memory.spec.ts` | `thumbReady` must be equal at baseline and lap 10 | Baseline is captured before thumbnails resolve (0); by lap 5 all 120 are ready. 0 → 120 is correct. Compare against `warm`, not `baseline`. |
| `matrix.spec.ts` | `answerClip` from element bottoms vs dock bottom | The card now caps at the dock and scrolls `.ans-body`. Measuring unscrolled boxes reports 63 px "hidden" at 1366×600 that a reader can reach. Scroll `.ans-body` first, or measure within the scroll container. |
| `matrix.spec.ts` | `previewCovered` walks all controls and scrolls the page | On Settings the scroll container is `.settings-sidebar`, not `.fld-page-scroll`; the page itself barely scrolls. It also counts `.fld-main` when `visibility: hidden` (first run / empty library). |
| `read-surfaces.spec.ts` | contrast control found by `aria-label`/text/`name` | The High contrast switch is labelled by `aria-labelledby`, so `contrastControls` reports 0. Resolve `aria-labelledby` before concluding the control is missing. |

**Fixed in this pass:** `interaction.spec.ts` now zooms until an edge is
reachable (R2), and contrast sampling skips `aria-hidden` decoration (R4).
`read-surfaces.spec.ts` and `interaction.spec.ts` both pass headed on the GPU.


## Open, outside this pass

- N8's timed 12-task human pass still needs a person.
- The sidecar is not bundled/frozen; `fovica-mcp` is not on PATH in a package.
- The live six-image OpenCode enrichment spike is still unrun.
