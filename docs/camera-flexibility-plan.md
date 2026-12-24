# Camera flexibility plan

Goal: make any reference inspectable from any angle without losing the thing you
are looking at. Today the camera only orbits the whole cloud from a narrow band
of pitches, and it cannot be moved sideways at all.

All findings below were verified in `app/src/field/scene.ts` on 2026-12-15.

## What is actually limiting the camera

| # | Limit | Where | Effect |
|---|---|---|---|
| 1 | Pan is declared but never applied | `onPointerMove` ignores `dragMode`; the drag branch always adds yaw/pitch and sets `targetCamX = camX` | Middle/right drag orbits exactly like left drag. There is no way to move the view sideways; only orbit, wheel and selection focus move the camera. |
| 2 | Zoom is anchored to the view centre | `onWheel` scales `targetZoom`; `project` applies zoom around `cx, cy` | Wheel-zooming on an item near the edge pushes it further out. You then re-orbit to find it. |
| 3 | Pitch is clamped to ±0.7 rad (±40°) | Three separate literals: drag, shift+wheel, parallax in `render` | You cannot look at the cloud from above or below, which is exactly where overlapping lobes separate. |
| 4 | Orbit pivots on the world origin | `targetCamX = camX` after a drag; selection focus is a one-off | Selected items only stay framed at the angle they were framed at. Orbiting swings them away. |
| 5 | No keyboard camera path, no reset key | Only the HUD `Fit` button calls `fit()` | Keyboard-only use cannot change the view at all. |
| 6 | Zoom ceilings disagree | `onWheel` max `max(5, fitRef*6)`; `onDoubleClick` max `fitRef*3.5` | Double-click cannot reach the zoom the wheel allows. |

## Plan

### Phase 1 — move pan into view space

Replace the world-space `camX/camY` with `panX/panY` applied after the yaw/pitch
rotation in `project()`:

```
u = rx - panX
v = ry - panY
sx = cx + u * p * zoom
sy = cy + v * p * zoom
```

Why this refactor is the first step: world-space pan cannot express
pointer-anchored zoom or pivot orbit without degenerate math at yaw ±90°, while
view-space pan makes all three one-line operations.

Touch points: `project`, `focusOn`, `queryFocus`, `fit`, the easing block and
`needsFrame`/`drawn` in `render`, and `snapshot().info`. `hitTest`, edge
hit-testing and labels already work from `sx/sy` and are untouched.

`focusOn` keeps its easing signature; the target becomes "the pan that puts this
node at the centre of the free area, at the target yaw/pitch". `fit()` zeroes
the pan along with the angles.

### Phase 2 — gestures

- **Middle or right drag pans.** Screen delta divided by `(perspective * zoom)`,
  eased like the rest of the camera.
- **Space + left drag pans too.** Space held turns the orbit gesture into pan on
  the canvas only: swallow the keydown so the page does not scroll, keep the
  drag's release from selecting, and ignore it while a text field has focus.
- **Wheel zoom anchors on the pointer.** `pan' = R(point under cursor) − (cursor − centre) / (p * zoom')`.
- **Pan clamp.** Recompute the rotated cloud extent when yaw/pitch change and
  clamp pan to it (8 units of slack), so the farthest node can reach the middle
  of the free area and the cloud can never be panned out of reach. The free area
  comes from the existing insets, not the full canvas.

### Phase 3 — angles

- Raise the pitch clamp to **±1.25 rad (~72°)** from ±0.7, in one named constant
  instead of three literals.
- Stops short of ±90° on purpose: at edge-on the depth axis collapses, every
  node lands on one line, and the parallax cue is lost. The projection stays
  numerically safe (denominator `CAMERA 1150` vs `|rz2| ≲ 600`).
- Keep shift+wheel pitch on the same clamp.

### Phase 4 — orbit around the thing you are looking at

- With a node selected (or hovered), a drag orbits **that node as the pivot**:
  yaw/pitch change, then pan is recomputed so the pivot keeps its screen point.
- With nothing selected, orbit stays on the cloud centre as today.
- `Fit` restores centre, default angles, fit zoom and zero pan.

### Phase 5 — affordances

- HUD hint: `Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to focus · 0 to reset`.
- Keyboard, only if wanted: arrows pan, `+`/`-` zoom, `0` reset. Needs the canvas
  to become focusable; conflicts with `T` and `Escape` must be checked.

### Phase 6 — verification

1. `npm run build`, then headed `clarity.spec.ts` and `interaction.spec.ts`
   (`FOVICA_AUDIT_NO_SERVER=1`, `FOVICA_AUDIT_HEADED=1`, preview on 4173).
2. `audit/camera.spec.ts` is the acceptance test. It drives the real gestures
   and asserts:

   | Case | Assertion |
   |---|---|
   | Fit reference state | `yaw 0.62`, `pitch -0.34`, `pan 0`, zoom > 0 |
   | Middle drag | `pan` moves > 10, `yaw`/`pitch` move < 0.005 |
   | Space + left drag | pans, does not orbit, does not select |
   | Wheel on a node | zoom up > 15%, node stays within 6 px of the pointer |
   | Shift + wheel | pitch passes the old 0.7 limit and stops at ±1.25 |
   | Orbit with a selection | `yaw` turns > 0.15 rad, selected node stays within 12 px |
   | Fit after all of it | angles and pan return to defaults |

3. Screenshots from the spec: `panned-dark`, `pitch-max-dark`,
   `pivot-orbit-dark`.
4. Perf: pan/zoom frames should keep p95 at 4.3 ms; watch the still-open R1
   render hitch (`docs/audit/2026-12-15-revalidation/`).

## Status

**Implemented 2026-12-16.** Phases 1–4 and the HUD hint are in
`app/src/field/scene.ts`; the acceptance test is `app/audit/camera.spec.ts`.
Headed on the RTX 2060 (ANGLE D3D11), every case passes: pan moved the camera
without touching the angles, pointer-anchored zoom drifted 1.8–2.5 px across a
2.4× zoom, pitch reached exactly ±1.25 rad, pivot orbit held the selected node to
1.6–1.9 px across a 0.54 rad turn, and Fit restored the defaults.
`clarity.spec.ts` and `interaction.spec.ts` still pass. Re-run after the corpus
trim (60 nodes) also passes; the harness now resolves the anchor through
`hitTest`, because picking a node by its own coordinates can measure a different
node that sits in front of it.

One guard came out of the screenshots: a selection panned out of the free area
is not used as a pivot, so an orbit cannot swing around an off-screen point.

Keyboard camera control (decision 4) is still deferred.

## Decisions before implementation

| # | Question | Decision |
|---|---|---|
| 1 | Orbit pivot: selection-first or always the cloud centre? | **Decided: selection-first.** Dragging with a node selected orbits that node and keeps it framed; with nothing selected it orbits the cloud centre. |
| 2 | Pitch range: 72° or closer to 85°? | **Decided: ±1.25 rad (~72°).** Look over and under the cloud without collapsing it edge-on. |
| 3 | Pan binding: middle/right only, or also Space/Alt + left drag? | **Decided: middle/right drag, plus Space + left drag.** Space is unused today; its keydown must not scroll the page and a Space-drag release must not select. |
| 4 | Keyboard camera path now or later? | Later, as its own pass. It is an accessibility change, not an angle fix. |

## Risks

- View-space pan changes what `focusOn` stores; the query focus and double-click
  paths must be re-checked against `homeX/homeY` (query lens moves `x/y`, not
  `homeX/homeY`).
- Pan bounds depend on the free-area rect; the compact corner preview has
  different insets and must clamp the same way.
- Deep pitch plus perspective: verify no node is drawn inverted or visibly
  oversized at the extreme.
- `clarity.spec.ts` drives `zoom`/`focusOn` directly, so it survives the change,
  but `fit(false)` must also clear the pan or the screenshots shift.
