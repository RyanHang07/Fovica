# Motion implementation for grouping animations in Canvas/WebGL node-link maps

Scope: techniques, libraries and exact APIs for smooth grouping and regrouping animation in Fovica (React 19 + Vite, Tauri/WebView2, Canvas 2D, d3-force, GSAP 3, Lenis). Researched 2026-11-17. "Cited Findings" are taken from the linked page. "Inferences" are the researcher's engineering judgment and are not sourced claims.

## Layout interpolation: tween between position sets vs force simulation with changing targets (d3-force, GSAP stagger/ticker/Flip)

### Takeaway
The most controllable pattern is a hybrid. Run the target layout offline with `simulation.stop(); simulation.tick(300)` (in a worker for large graphs), store each node's source and target, then tween with one global eased `t` driven by `gsap.ticker`, with an optional per-node stagger. Changing `forceX`/`forceY` targets and reheating with `alphaTarget(0.3).restart()` produces organic but less predictable motion. GSAP Flip is DOM-only, so it does not apply to canvas nodes, but its "record first, set last, invert, play" logic maps directly onto storing `sx/sy` and `tx/ty`.

### Cited Findings
- d3-force simulation defaults: `alpha` 1, `alphaMin` 0.001, `alphaDecay` `1 - pow(0.001, 1/300)` ≈ 0.0228 (about 300 iterations), `alphaTarget` 0, `velocityDecay` 0.4. — [d3-force simulation](https://d3js.org/d3-force/simulation)
- Each `tick()` does four things: alpha += (alphaTarget − alpha) × alphaDecay; every force runs; velocity −= velocity × velocityDecay; position += velocity. Manual `tick(n)` calls do not dispatch `tick` or `end` events. — [d3-force simulation](https://d3js.org/d3-force/simulation)
- `restart()` together with `alphaTarget`/`alpha` "reheats" the simulation, for example during a drag. The canonical drag code is `simulation.alphaTarget(0.3).restart()` on start and `alphaTarget(0)` on end. An `alphaTarget` above `alphaMin` keeps the simulation running indefinitely. — [d3-force simulation](https://d3js.org/d3-force/simulation)
- Static layouts: call `simulation.stop()` and then `simulation.tick(300)`. "For large graphs, static layouts should be computed in a web worker to avoid freezing the user interface." — [d3-force simulation](https://d3js.org/d3-force/simulation)
- `d3.forceX(x)` / `d3.forceY(y)`: the target defaults to 0, the accessor takes `(node, index)`, and the result is **cached** until the accessor is set again. To retarget, call `.x(fn)` again. `strength` defaults to 0.1, and each application adds `(target − x) × strength` to the velocity. Values outside [0, 1] are not recommended. `d3.forceRadial(r, x, y)` also has a default strength of 0.1. — [d3-force position](https://d3js.org/d3-force/position)
- GSAP tween defaults: `duration` 0.5 s, `ease` "power1.out", `overwrite` false. `immediateRender` defaults to true for `from()`/`fromTo()` and false for `to()`. — [GSAP Tween docs](https://gsap.com/docs/v3/GSAP/Tween/)
- GSAP stagger object: `each` (seconds between starts), `amount` (total seconds spread across all items), `from` ("start", "center", "edges", "random", "end", an index, or `[0.5,0.5]`-style progress values with a grid; **default 0**), `grid` (`[rows, cols]` or `"auto"`), `axis` ("x"/"y"), `ease` (distribution of start times, **default "none"**), and nested `repeat`. — [GSAP Staggers](https://gsap.com/resources/getting-started/Staggers/)
- `gsap.ticker.add(fn, once?, prioritize?)` (flags since 3.10.0). The callback receives `(time [s], deltaTime [ms], frame)`. The ticker runs on `requestAnimationFrame` and falls back to `setTimeout`. `gsap.ticker.fps(n)` caps the rate, `deltaRatio(fps=60)` is available, and `lagSmoothing` is on by default with threshold 500 ms and adjustedLag 33 ms (`lagSmoothing(0)` disables it). — [gsap.ticker](https://gsap.com/docs/v3/GSAP/gsap.ticker/)
- GSAP Flip API: `Flip.getState(targets, {props})`, `Flip.from(state, {absolute, nested, scale, simple, prune, fade, targets, toggleClass, zIndex, spin, onEnter, onLeave, ...tweenVars})` (returns a timeline), `Flip.fit`, `Flip.batch(id)`, `Flip.to`, `Flip.isFlipping`, `Flip.killFlipsOf`, `Flip.makeAbsolute`. Targets are selectors, Elements or NodeLists, and it "does not accommodate 3D transforms". The documentation mentions no canvas use. — [GSAP Flip](https://gsap.com/docs/v3/Plugins/Flip/)
- Peter Beshai's canvas technique (Bocoup, 2017): each point stores `sx/sy` (source) and `tx/ty` (target). One `d3.timer` computes `t = min(1, elapsed/1500)` passed through `d3.easeCubic`, and each point lerps between source and target. Each frame clears the canvas and draws points with `fillRect` (not `arc`). The timer stops at t=1. The demo animates 7,000 points. He reports that canvas degrades above about 5k points and runs into trouble near 10k, and recommends WebGL/regl beyond that. — [Bocoup: Smoothly animate thousands of points](https://bocoup.com/blog/smoothly-animate-thousands-of-points-with-html5-canvas-and-d3)

### Inferences
- Recommended regroup pipeline for Fovica:
  1. Snapshot `sx, sy` from the current positions.
  2. Clone the nodes into a worker, apply the new grouping forces (`forceX/forceY` to the cluster centroid at strength 0.1–0.3, plus `forceCollide`), `stop()`, `tick(300)`, and post back `tx, ty` as a Float32Array.
  3. Tween one proxy object `{t:0}` to 1 with GSAP (`duration` around 0.8–1.2 s, ease "power2.inOut" or "expo.inOut"; the default power1.out feels abrupt for spatial moves), and render in a `gsap.ticker` listener.
  4. On complete, write `x=tx, y=ty` back into the live simulation and leave it cold (`alpha(0)`) or give it a tiny reheat (`alpha(0.05)`) so drag still works.
- Staggering per node without 1,000 tweens: compute a per-node delay `d_i` yourself (for example by distance from the cluster centroid, normalized to [0, 0.3]) and evaluate `local_t = clamp((t − d_i)/(1 − maxDelay))` inside the render loop. This copies the `from:"center"` / `amount` semantics of GSAP stagger at O(1) tween cost.
- The live-simulation alternative (retarget `forceX.x(fn)` and call `alphaTarget(0.3).restart()`, then return to 0) gives physically plausible "gathering" but has no fixed duration, overshoots under velocityDecay 0.4, and jitters labels and hulls. Use it for continuous interaction such as dragging, not for discrete regroup transitions.
- Lenis drives scroll and should not own the map's frame loop. Use one ticker (gsap.ticker) for both Lenis (`lenis.raf(time*1000)`, the common integration pattern) and the canvas draw, so they never double-render. This integration was not verified against the Lenis docs in this pass.

### Gaps
- I did not verify a GSAP-documented canvas pattern beyond the ticker API, or official Lenis plus GSAP ticker guidance.
- I did not confirm whether GSAP plugins (Flip, etc.) are licence-free since 3.13 from the docs page I fetched.

## Hull and region morphing (resampling, flubber, d3-interpolate-path, d3-contour density, BubbleSets, hull.js)

### Takeaway
For convex hulls that change point count, the cheapest robust method is to resample both hulls to a fixed N points (for example 64) by arc length, align the start index and winding, and lerp. Rebuilding the hull each frame from the moving nodes (d3.polygonHull) is also cheap and often looks best. flubber gives higher-quality arbitrary morphs, but you should precompute the interpolator once per transition. d3-contour density and BubbleSets give blobby regions but cost far more per frame, so compute them at the endpoints, or throttled, and crossfade.

### Cited Findings
- flubber: `interpolate(from, to, {string=true, maxSegmentLength=10})` returns `f(t)`. A lower `maxSegmentLength` is smoother but costs more, and `false`/`Infinity` disables the added points. It also offers `toCircle`, `toRect`, `fromCircle`, `fromRect`, `separate(from, toList, {single=false})`, `combine`, `interpolateAll`, `toPathString`, and `splitPathString`. Inputs are SVG path strings or rings `[[x,y],...]`. `string:false` returns point arrays, which suits canvas. — [flubber README](https://github.com/veltman/flubber)
- flubber limitations: shape matching is a "best-guess" approach, only the first outer ring is used (holes are ignored), curves are polygonized, and `separate` "isn't terribly performant". — [flubber README](https://github.com/veltman/flubber)
- d3-interpolate-path: `interpolatePath(a, b, excludeSegment)` extends both paths to the same number of points and then interpolates linearly, using De Casteljau's algorithm for Béziers. `interpolatePathCommands(aCmds, bCmds)` and `pathCommandsFromString(d)` work on command arrays, which suits canvas. — [d3-interpolate-path](https://github.com/pbeshai/d3-interpolate-path)
- `d3.contourDensity()` defaults: `size` [960, 500], `cellSize` 4 (rounded down to a power of two), about 20 thresholds, `bandwidth` ≈ 20.49 (Gaussian standard deviation). It returns GeoJSON MultiPolygons with `.value`. `density.contours(data)` returns `contour(value)`, which reuses the grid for extra levels without recomputing it. A smaller `cellSize` is more detailed but more expensive. — [d3-contour density](https://d3js.org/d3-contour/density)
- bubblesets-js usage: create `new BubbleSets.BubbleSets()`, call `pushMember(BubbleSets.rect(...)/circle(...))`, then `compute()`, then post-process with `.sample(8).simplify(0).bSplines().simplify(0)`, and draw with `path.draw(ctx)` directly to a Canvas 2D context. The README lists no option defaults or performance figures. — [bubblesets-js](https://github.com/upsetjs/bubblesets-js)
- hull.js: `hull(points, concavity=20, format)`. `concavity` 1 gives a thin shape and `Infinity` gives the convex hull, returned clockwise. The README states the library is "unmaintained and deprecated". — [hull.js](https://github.com/AndriiHeonia/hull)

### Inferences
- Approach per frame, with estimated cost:
  - **Recompute convex hull from current node positions** (`d3.polygonHull`, O(n log n)) plus padding by offsetting or a rounded stroke (`lineJoin="round"`, wide `lineWidth`). For 50–500 nodes per cluster this costs microseconds, and the hull tracks the nodes exactly as they move. It handles "gathering" without any shape morph. This is the default recommendation.
  - **Resample-and-lerp** (fixed N=64, arc-length): use this when a hull must morph independently of node motion, for example when a cluster dissolves into two. To avoid twisting, rotate the start index of one ring to minimize total squared distance (O(N²), done once) and ensure both rings share a winding.
  - **flubber**: build the interpolator once per transition (set-up cost), then the per-frame `f(t)` is a cheap lerp. Use `separate`/`combine` for split and merge only for a handful of clusters, given its noted slowness.
  - **Contours/BubbleSets/metaballs**: too heavy to rebuild every frame for many clusters on Canvas 2D. Compute them at t=0 and t=1 (or every k frames), then crossfade opacity, or resample to N points and lerp. As a GPU alternative, metaballs can be drawn as a blurred-alpha field with a threshold shader in WebGL.
- When moving away from hull.js, concaveman (mapbox) is a common maintained replacement. Not verified here.

### Gaps
- I did not retrieve BubbleSets option defaults (`maxRoutingIterations`, `pixelGroup`, `edgeR0/R1`, `nodeR0/R1`, `morphBuffer`) or the Collins et al. 2009 paper text.
- I found no published per-frame benchmarks for flubber, BubbleSets or contourDensity.

## Label animation (crossfade vs move, collision during motion, stable anchors)

### Takeaway
Mature map and graph renderers either hide labels while things move (sigma `hideLabelsOnMove`, off by default) or run collision then fade labels in and out over about 300 ms (MapLibre `fadeDuration` 300). For Fovica, move each cluster label with its cluster centroid when the cluster persists. Crossfade (fade out over ~150 ms, fade in over ~300 ms at the end) when cluster identity changes. Run label collision only at endpoints or at a throttled rate, never per frame on moving labels.

### Cited Findings
- sigma.js `DEFAULT_SETTINGS`: `hideEdgesOnMove` false, `hideLabelsOnMove` false, `renderLabels` true, `renderEdgeLabels` false, `labelDensity` 1, `labelGridCellSize` 100, `labelRenderedSizeThreshold` 6, `stagePadding` 30, `zoomDuration` 250, `doubleClickZoomingDuration` 200, `inertiaDuration` 200. — [sigma settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)
- MapLibre GL JS `fadeDuration`: "Controls the duration of the fade-in/fade-out animation for label collisions after initial map load, in milliseconds." The default is 300. `crossSourceCollisions` defaults to true. — [MapLibre MapOptions](https://maplibre.org/maplibre-gl-js/docs/API/type-aliases/MapOptions/)
- Mapbox style spec: "Collision-based symbol fading is controlled independently of the style's `transition` property". The root `transition` example is `{"duration": 300, "delay": 0}`. — [Mapbox style spec root](https://docs.mapbox.com/style-spec/reference/root/)

### Inferences
- sigma's grid-based label selection (`labelGridCellSize` 100 px, `labelDensity`) is a cheap, proven heuristic. Bucket labels into screen-space cells and keep the top-priority label per cell. That costs O(n) per frame and is safe during motion, unlike pairwise rectangle collision.
- Anchor stability: give each cluster label a persistent ID, matched by maximum member overlap (Jaccard) between the old and new grouping. Labels that match move with a tweened centroid. Unmatched labels crossfade. Add hysteresis (only swap a cell's winner when the new one beats the old by a margin) to stop labels flickering.
- Serif labels on canvas: cache measured widths (`measureText` is costly at scale), and snap to whole pixels only when at rest. Sub-pixel text during motion is smoother but blurrier.

### Gaps
- I did not find documentation of sigma's internal label hysteresis or "label in motion" logic beyond the settings themselves.

## Edge handling during motion

### Takeaway
Industry renderers offer "hide edges on move" as an opt-in (sigma `hideEdgesOnMove`, Cytoscape `hideEdgesOnViewport`, both false by default, and Cytoscape now calls its options "largely moot"). On Canvas 2D with hundreds to a few thousand edges, fade edge alpha toward about 0.15–0.3 during a regroup rather than hiding them. Compute curve control points from the current interpolated endpoints, not tweened separately.

### Cited Findings
- Cytoscape.js `hideEdgesOnViewport` defaults to false: it is "A rendering hint that when set to true makes the renderer not render edges while the viewport is being manipulated", and the docs say these hints are "now largely moot". Related hints: `textureOnViewport` false, `motionBlur` false, `motionBlurOpacity` 0.2, `pixelRatio` 'auto' ("1.0 recommended, if set"). — [Cytoscape.js docs](https://js.cytoscape.org/)
- sigma `hideEdgesOnMove` defaults to false. — [sigma settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)
- regl-scatterplot draws point connections as splines, with `pointConnectionMaxIntPointsPerSegment` 100 and `pointConnectionTolerance` 0.002. Connection opacity is low by default (`pointConnectionOpacity` 0.1, `pointConnectionOpacityActive` 0.66). — [regl-scatterplot](https://github.com/flekschas/regl-scatterplot)

### Inferences
- If edges are quadratic curves, derive the control point each frame from the current endpoints (for example midpoint plus perpendicular offset × length). Curves then stay attached and never "swim".
- Batch all edges of one style into a single `beginPath()` … `stroke()` call. Per-edge `stroke()` is the main Canvas 2D cost.
- For edge bundles that split on regroup, fade the old bundle out and the new one in rather than morphing bundle geometry. Splitting a bundle has no clean one-to-one point correspondence.
- Edges between members of the same cluster can fade out entirely during a "gather", because the hull carries that information.

### Gaps
- I found no source documenting animated edge-bundle splitting in a web library.

## Performance (Canvas 2D vs WebGL, workers, OffscreenCanvas, atlases, DPR)

### Takeaway
At Fovica's scale (120 assets now, planned up to about 1–5k), Canvas 2D is viable for dots plus about 1–2k visible thumbnails if you batch draw calls, cull to the viewport, and cap DPR. WebGL (regl, cosmos.gl, deck.gl) becomes necessary near 5–10k animated marks or with many visible textured quads. Move the force layout to a worker. OffscreenCanvas is baseline-available and lets the whole renderer move off the main thread.

### Cited Findings
- Beshai reports that canvas degrades above about 5k points and runs into trouble near 10k, and moves to WebGL/regl for 100k points. — [Bocoup](https://bocoup.com/blog/smoothly-animate-thousands-of-points-with-html5-canvas-and-d3)
- regl-scatterplot claims "up to 20 million points" (in `performanceMode`, which can only be set at init and draws squares with no alpha blending). Transitions use `draw(points, {transition:false, transitionDuration:500, transitionEasing:cubicInOut})` and only apply when the point count is unchanged. — [regl-scatterplot](https://github.com/flekschas/regl-scatterplot)
- cosmos.gl runs layout and rendering on the GPU in fragment and vertex shaders (v3 is on luma.gl/WebGL 2), claims "hundreds of thousands of points and links". APIs include `setPointPositions(Float32Array)`, `setLinks`, `setPointClusters`, `setClusterPositions`, `setPointClusterStrength`, `fitViewDelay`, `fitViewPadding`, `setZoomTransformByPointPositions`, and config `simulationFriction`, `simulationGravity`, `simulationRepulsion`. — [cosmos.gl repo](https://github.com/cosmograph-org/cosmos)
- OffscreenCanvas: `canvas.transferControlToOffscreen()` → `worker.postMessage({canvas}, [canvas])`, and `requestAnimationFrame` works inside workers. `transferToImageBitmap()` and a `bitmaprenderer` context let one offscreen render feed visible canvases. It is "Baseline: Widely available" (since March 2023). — [MDN OffscreenCanvas](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas)
- d3-force advises computing static layouts for large graphs in a web worker. — [d3-force simulation](https://d3js.org/d3-force/simulation)
- Cytoscape recommends `pixelRatio` 1.0 if overriding. — [Cytoscape.js docs](https://js.cytoscape.org/)

### Inferences
- Canvas 2D checklist:
  - Use `ctx.setTransform` once per frame and avoid `save()`/`restore()` per node.
  - Draw dots as `fillRect` or one batched path (`moveTo`+`arc` under a single `fill()`).
  - Decode thumbnails once to `ImageBitmap` (`createImageBitmap(blob, {resizeWidth, resizeQuality})`) at a size matched to on-screen pixels, and draw with `drawImage`.
  - Cull nodes outside the viewport.
  - Cap DPR at `Math.min(devicePixelRatio, 2)`, and drop to 1 during heavy motion if needed.
  - Keep hull, label and edge layers on separate canvases only if they update at different rates.
- Image atlas: in WebGL, pack thumbnails into one or a few textures (PixPlot uses atlas textures, and deck.gl IconLayer uses an `iconAtlas` plus `iconMapping`), so thousands of quads draw in one call. In Canvas 2D an atlas helps less than ImageBitmap decoding, but `drawImage(atlas, sx, sy, sw, sh, dx, dy, dw, dh)` still avoids per-image texture uploads. Not source-verified in this pass.
- Budget: with layout in a worker and positions transferred as a Float32Array each frame (or only at transition endpoints with the hybrid tween), the main thread only lerps and draws. That is about 2–4 ms for 2k nodes on Canvas 2D (estimate, unmeasured). Use `requestIdleCallback` for non-urgent work such as BubbleSets or contour precompute and label width caching.

### Gaps
- I did not fetch PixPlot, deck.gl IconLayer or deck.gl `transitions` docs, so their exact API names and defaults are unverified here.
- I did not fetch ngraph (anvaka) docs.
- I found no WebView2-specific canvas benchmarks.

## Semantic zoom transitions (dot to thumbnail, zoom-to-fit camera tweens)

### Takeaway
Use `d3.interpolateZoom` (van Wijk and Nuij, rho √2) for camera moves between distant views, scaling its recommended `duration` (ms). For the dot-to-thumbnail change, crossfade over a zoom-scale band rather than a time-based switch, so the transition is reversible and tied to the zoom.

### Cited Findings
- `d3.interpolateZoom(a, b)` takes views `[cx, cy, width]`, is based on van Wijk and Nuij "Smooth and efficient zooming and panning", has a `.duration` property in ms derived from the path length (multiply by a factor *V* to speed up or slow down), and `d3.interpolateZoom.rho(rho)` with a default of √2. A rho near 0 is almost linear. — [d3-interpolate zoom](https://d3js.org/d3-interpolate/zoom)
- d3-zoom: `zoom.interpolate` defaults to `interpolateZoom`, `zoom.duration` defaults to 250 ms (double-click and tap), and `zoom.scaleExtent` defaults to [0, ∞] (not enforced by `zoom.transform`). `selection.transition().duration(750).call(zoom.transform, t)` tweens using interpolateZoom and emits start, zoom and end events. Zoom is DOM-agnostic and works with Canvas: apply `context.translate(t.x, t.y); context.scale(t.k, t.k)`, with translate before scale. — [d3-zoom](https://d3js.org/d3-zoom)
- regl-scatterplot camera tweens: `zoomToPoints(points, {padding:0, transition:false, transitionDuration:500, transitionEasing:cubicInOut})`, `zoomToArea`, `zoomToLocation`, `zoomToOrigin`. — [regl-scatterplot](https://github.com/flekschas/regl-scatterplot)
- sigma camera default `zoomDuration` 250. — [sigma settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)

### Inferences
- Without d3-zoom, drive the camera with GSAP: `const i = d3.interpolateZoom(a, b); gsap.to(proxy, {t:1, duration: i.duration/1000 * 0.8, ease:"power2.inOut", onUpdate: () => setView(i(proxy.t))})`. Convert `[cx, cy, w]` to a transform as k = viewportWidth / w.
- Dot to thumbnail: define a scale band, for example k in [k0, k1]. Compute `a = smoothstep(k0, k1, k)`. Draw the dot with alpha 1−a and radius growing toward half the thumbnail side, and draw the thumbnail with alpha a and size lerping from the dot diameter to its full side. Only start image decoding when k approaches k0 and the node is in view. Because this is zoom-driven rather than time-driven, it reverses cleanly.

### Gaps
- I did not fetch the van Wijk and Nuij 2003 paper itself. I did not open the Observable "smooth zooming" notebooks.

## Reduced motion

### Takeaway
Read `matchMedia("(prefers-reduced-motion: reduce)")` once and listen for changes. Use `gsap.matchMedia()` so GSAP-built tweens revert automatically when the preference flips. In reduced-motion mode, replace spatial travel with a short opacity crossfade, or jump straight to the end state.

### Cited Findings
- `gsap.matchMedia(scope?)` (v3.11.0+) provides `mm.add(queryOrConditions, handler(context), scope?)`. With a conditions object, the handler gets `context.conditions` (booleans per named condition) and re-runs when any condition toggles. Animations created in a handler revert automatically when the query stops matching. A handler can return a cleanup function. `mm.revert()` and `gsap.matchMediaRefresh()` are also available. The documented example has one handler for `(prefers-reduced-motion: no-preference)` and one for `(prefers-reduced-motion: reduce)`. — [gsap.matchMedia](https://gsap.com/docs/v3/GSAP/gsap.matchMedia()/)
- regl-scatterplot has no reduced-motion option. Transitions only run when `transition:true`, so the app must gate them itself. — [regl-scatterplot](https://github.com/flekschas/regl-scatterplot)

### Inferences
- Since most of Fovica's motion is imperative (one proxy tween plus a ticker), a simple `const reduce = useSyncExternalStore(subscribeToMQ, () => mq.matches)` flag passed into the transition factory is enough. Under reduce: duration 0 for position changes (or a ≤150 ms opacity crossfade between the before and after frames), no stagger, and camera moves that cut or use a very short linear fade. Keep zoom-driven semantic crossfades, because they are user-driven rather than autonomous motion.

### Gaps
- None material.

## Notable open-source examples to study

### Takeaway
regl-scatterplot (transition API with equal-count constraint), cosmos.gl (GPU layout with cluster forces), Beshai's canvas and regl series (source/target lerp pattern), and sigma.js (label grid and hide-on-move settings) are the most directly reusable references.

### Cited Findings
- regl-scatterplot: `draw(points, {transition, transitionDuration:500, transitionEasing:cubicInOut, preventFilterReset:false})`, where a transition requires the same point count. — [regl-scatterplot](https://github.com/flekschas/regl-scatterplot)
- cosmos.gl cluster APIs (`setPointClusters`, `setClusterPositions`, `setPointClusterStrength`) map directly onto "nodes gathering into clusters" on the GPU. — [cosmos.gl](https://github.com/cosmograph-org/cosmos)
- Beshai's canvas demo (7k points, 1500 ms, easeCubic, MIT gist), with the regl follow-ups "Animate 100,000 points with regl I–III" as gists. — [Bocoup](https://bocoup.com/blog/smoothly-animate-thousands-of-points-with-html5-canvas-and-d3); [gist](https://gist.github.com/pbeshai/66f1a837ec33f787dace43e1b5039e31)
- d3 Zoom Canvas example. — [Observable @d3/zoom-canvas](https://observablehq.com/@d3/zoom-canvas)

### Inferences
- The equal-point-count constraint in regl-scatterplot is worth copying: keep a stable node array and index order across regroupings, and make "entering" or "leaving" nodes animate opacity and scale from or to their cluster centroid, rather than changing array length mid-tween.

### Gaps
- I did not inspect the anvaka/ngraph libraries (ngraph.forcelayout, VivaGraph), deck.gl `transitions` (attribute transitions with `duration`/`easing`/`type: 'interpolation'|'spring'`, unverified), or the Observable smooth-zooming notebooks in this pass.
