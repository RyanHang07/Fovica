# Audit metrics

Every metric names its source so a number can be reproduced or rejected. A
result without a scenario, viewport and sample count is not a result.

## Environment block

Recorded once per run:

| Field | Source |
|---|---|
| Browser / version | `navigator.userAgent` |
| Platform | `navigator.platform` |
| Viewport / DPR | Playwright viewport + `devicePixelRatio` |
| GPU | `WEBGL_debug_renderer_info` `UNMASKED_RENDERER_WEBGL` |
| Hardware concurrency | `navigator.hardwareConcurrency` |
| Build | `dist` file list, git SHA, build timestamp |
| Sidecar | base URL, token (not printed beyond `dev`), asset count, `/health` |
| Data | assets, images, CLIP rows, layout rows, edge count |
| Fixture | must be false; run fails if the fixture banner exists |

## Startup

| Metric | Definition | Budget |
|---|---|---|
| `nav.responseEnd` | Navigation Timing response end | informational |
| `fcp` | First Contentful Paint | ≤ 1.0 s (proposed) |
| `canvasVisible` | `performance.now()` when `.fld-main canvas` has a non-zero box | ≤ 0.8 s (proposed) |
| `assetsResponse` | Response end of the first `/api/v1/assets` | ≤ 1.0 s warm (proposed) |
| `nodes120` | First frame where `__fieldScene.nodes.size === assetCount` | ≤ 2.5 s (proposed) |
| `interactive` | A pointer event is handled without a long task | ≤ 2.5 s (proposed) |
| `bundleBytes` | Sum of built JS and CSS, raw and gzip | informational |

The proposed startup budgets are confirmed after P1. The frame bar is fixed:
p95 under 16.7 ms.

## Frames

Collected by a `requestAnimationFrame` loop installed before an action and
stopped after it. Deltas are wall-clock milliseconds between callbacks.

| Metric | Definition | Bar |
|---|---|---|
| `frames` | Number of rAF deltas in the sample | n/a |
| `p50`, `p95`, `p99` | Percentile of deltas | p95 < 16.7 ms |
| `dropped16` | Deltas > 16.7 ms, as a share | < 5% (proposed) |
| `dropped50` | Deltas > 50 ms | 0 in idle; counted in transitions |
| `longest` | Maximum delta | < 50 ms except page transitions |
| `fps` | `1000 / mean(delta)` | reported, not the gate |

Page transitions and the first query are allowed one bounded stall; the report
states the duration instead of hiding it in an average.

## Long tasks

`PerformanceObserver({ entryTypes: ['longtask'] })` with `buffered: true`.
Recorded name, start and duration. Anything over 50 ms is listed individually;
anything over 200 ms is P0/P1 material until explained.

## Input latency

For pointer moves and wheel events, record:

```
dispatch = performance.now() at the DOM event
paint   = timestamp of the next rAF after dispatch
latency = paint - dispatch
```

Report p50/p95 per scenario. The target is under one frame at p95, under 50 ms
at worst.

## Map state (from `__fieldScene.snapshot()`)

`nodes`, `edges`, `lit`, `zoom`, `insetRight`, `thumbs`, `edgeBrightness`.
Used to prove the screenshot state, not to grade it.

| Check | Pass |
|---|---|
| Visible nodes | equals the 120 real assets |
| Lit count | equals the answer card's count |
| Thumbnails | visible tiers present at mid/close zoom |
| Base edges | within the 120/24/6 tier budget |
| Selection glow | only the selected node glows |
| Hull owner | query winner while a query is active, else selected region |

`thumbs` counts sprites the scene believes are ready. P3 found that a ready flag
can be true while the texture is Pixi's empty 1×1, so the flag is not proof of a
drawn thumbnail. Pixel evidence decides.

## Clarity

### Map luminance

Screenshots are sampled over the exposed map only (x 0.02–0.55 × width,
y 0.12–0.90 × height) with `audit/luminance.py`. Per image it reports mean, p10,
median, p90, p99 and the share of near-black (< 8) and bright (> 200) pixels on
the 0–255 scale.

Bars used to rank P3:

| Measure | Bar |
|---|---|
| Dark field p99 | ≥ 90 (a reference mark must reach visible luminance) |
| Dark field bright share | > 0 above a thumbnail tier |
| Light field dark share | > 0 above a thumbnail tier |
| Silent failed previews | 0 nodes counted as a thumbnail while drawing nothing |

### Measured contrast

For every visible text element with content:

1. computed `color`, `font-size`, `font-weight`;
2. nearest non-transparent background colour up the ancestor chain;
3. WCAG 2.2 contrast ratio.

A run is graded only when it is actually on screen and on top. Five sample
points across the text box are hit-tested with `document.elementFromPoint`; the
run counts only if a point belongs to the text element (or an ancestor that let
the pointer through). This removes text under a loaded thumbnail, under the
answer sheet or scrolled outside the viewport. Without this rule, clipped tile
initials alone inflated home from 17 measured runs to 137.

Text opacity is composed before measuring. Report per surface: element count,
failures under 4.5:1 (normal) and 3:1 (large, ≥ 24 px or ≥ 18.66 px bold). Text
over the canvas is measured from the screenshot pixels, because the canvas is
not a DOM background. P4 results:

| Surface | Runs | Under AA |
|---|---|---|
| Search home (dark) | 17 | 2 |
| Answer strong / nothing / near-miss | 29 / 25 / 34 | 15 / 13 / 16 |
| Detail from answer / Library | 29 / 31 | 20 / 20 |
| Library dark / light | 15 / 17 | 2 / 4 |
| Clusters / Upload / Approve | 6 / 9 / 12 | 5 / 3 / 9 |
| Audit / Settings / appearance | 24 / 19 / 9 | 13 / 4 / 5 |

All genuine failures are `--ink-3` at 10–12 px: 3.57–3.91:1 dark, 3.67–3.69:1
light. The decorative `aria-hidden` bar slash (1.61) is excluded from ranking.

## Read-surface structure

| Check | Definition | Bar |
|---|---|---|
| `container` | scroll container `scrollHeight/clientHeight/overflowY` and horizontal overflow | no horizontal overflow; reachable maximum |
| `bodyScrolls` | document taller than the viewport | false |
| `clipping` | elements hiding overflow with `scrollWidth/Height` beyond the box | no lost words; ellipsis is allowed only with `title` + `aria-label` |
| `overflowing` | descendant right edge past the panel | none |
| `tabTrace` | focus after each Tab from an in-panel anchor | every step visible and inside `.fld-panel` |
| focus return | `activeElement` after Escape | the trigger, not `BODY` |

### Visual review

Each screenshot is reviewed at 100% for:

- hierarchy: one clear first read, then evidence;
- legibility: label, count and thumbnail readable without zooming the OS;
- overlap: labels, nodes, edges, sheet and footer;
- occlusion: thumbnails hidden by nodes or chrome;
- clipping: truncated words, hidden scrollbars, cut focus rings;
- signal discipline: only selection and query carry glow;
- dead space versus crowded space at the same viewport.

An issue needs a screenshot path, viewport, mode, state and a one-sentence
repair direction.

## Viewport and mode matrix

| Metric | Definition | Bar |
|---|---|---|
| `theme` / `contrast` | `documentElement.dataset` after a stored-settings reload | equals the requested mode in every combination |
| `panelInside` | panel rect against the viewport | inside on every shape |
| `documentOverflowX` | `scrollWidth - clientWidth` | 0 |
| `clippedInteractive` | topmost interactive control past a viewport edge, excluding in-scroller rows and the focus-only skip link | none |
| `clippedText` | text whose `scrollHeight` exceeds its clipped box | none beyond an ellipsis with a full-value affordance |
| `previewCovered` | controls whose centre lies inside the corner map preview while expanded | informational; must reach 0 at max scroll |
| `previewCoveredAtEnd` | page scrolled to its maximum, then re-test controls against the preview; a non-scrollable page keeps its at-rest count | 0 (unreachable control) |
| `previewReach` | scroll to maximum, then re-test every page control against the preview | 0 controls still covered |
| `answerClip` | lowest receipt (evidence row, chip, runner-up footer) minus the dock's bottom edge | ≤ 2 px |
| `answerCut` | which receipts are past the dock and by how much | empty |
| `fieldSpread` | node positions from `__fieldScene.nodes.thumb.getGlobalPosition()`: span, occupied fraction, distinct marks (< 8 px apart counts once), nearest pair | all nodes distinct; nearest pair ≥ 10 px |
| `firstClick` | click the topmost tile clear of the preview as soon as the page is visible, repeat until detail opens | first attempt lands |
| `settleTransition` | time until no `::view-transition*` animation is running | informational; a visible surface should accept input |

Mode is applied by seeding `fovica.settings.v1` and reloading, because Settings
exposes no theme or contrast control (A-011). High-contrast captures are
labelled token-only until that control exists.

## Memory

Via CDP `HeapProfiler.collectGarbage` + `Runtime.getHeapUsage`:

| Metric | Definition | Bar |
|---|---|---|
| `heapUsed` | JS heap after forced GC | baseline |
| `heapGrowth` | last minus baseline | < 20% or explained |
| `domNodes` | `document.getElementsByTagName('*').length` | stable |
| `textures` | Pixi `renderer.texture.managedTextures.length` | stable or bounded |
| `frameDrift` | p95 frame in the last sample minus the first | < 2 ms |

## Pass/fail vocabulary

- **Pass:** bar met in every audited viewport.
- **Conditional:** met in the primary viewports, missed in a named edge shape.
- **Fail:** bar missed in a primary viewport or the defect blocks a core task.
