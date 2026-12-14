# How network-visualization tools animate grouping, regrouping and relayout

Scope: motion, not static grouping (which the earlier report "Graph app node readability patterns.md" covered). Researched November 2026. Where a doc page did not state a default, it is listed as a gap rather than guessed.

## 1. Cambridge Intelligence KeyLines and ReGraph combos: open and close animation, arrangements, combo links, animated layouts

### Takeaway
KeyLines makes every combo operation (combine, uncombine, open, close, arrange) animated by default with a short 250 ms tween. Full layouts are slower: 700 ms with cubic easing. Expanding new data takes 1000 ms. Neighbours are pushed or pulled ("adapt") as a combo resizes, links into a combo merge into one combo link, and layouts move combo nodes as units while a separate arrange call places their contents.

### Cited Findings
- `chart.combo().combine(comboDefinition, options)`: `options.animate` defaults to `true` and `options.time` to `250` ms. `select` defaults to `true`. `arrange` defaults to `'lens'` for circular combos and `'grid'` for rectangular ones. The combo's `position` defaults to `'average'` (alternative `'first'`), and its `open` defaults to `false`. A red counter glyph sits top right by default; `glyph: null` turns it off. — [KeyLines Combos API](https://developers.cambridge-intelligence.com/api/keylines/combos)
- `uncombine(id, options)`: `animate: true`, `time: 250`, `full: false` (true also uncombines nested combos), `select: true`. — [KeyLines Combos API](https://developers.cambridge-intelligence.com/api/keylines/combos)
- `open(ids, options)` and `close(ids, options)`: `animate: true`, `time: 250` ms, and `adapt: 'all'` (alternatives `'inCombo'` and `'none'`). — [KeyLines Combos API](https://developers.cambridge-intelligence.com/api/keylines/combos)
- `arrange(id, options)`: `name` is `'lens'` (circular) or `'grid'` (rectangular) by default. The other names are `'concentric'`, `'sequential'` and `'none'`; `'none'` keeps items where they are. Other defaults: `tightness: 5` (range 0 to 10), `resize: true` (the combo resizes to fit its contents), `adapt: 'all'`, `animate: true`, `time: 250`, `gridShape: 'auto'`, `linkShape: 'direct'`, `orientation: 'down'`, `packing: 'aligned'`, `spacing: 'auto'`, `stretch: 1`, `straighten: true`. — [KeyLines Combos API](https://developers.cambridge-intelligence.com/api/keylines/combos)
- Double-clicking a combo toggles open and closed, and "the change is animated by default." — [KeyLines Combos docs](https://developers.cambridge-intelligence.com/docs/keylines/combos)
- Adapt behaviour: by default, adjacent nodes are pushed away from or pulled toward a combo as it grows or shrinks. `'inCombo'` limits the adjustment to the parent combo, and `'none'` turns it off. The option exists on open, close, arrange and transfer. Grid-arranged combos always adapt to keep their grid shape. Adaptation happens only when an existing combo changes size, so creating a new combo does not move other items. The docs warn that push and pull can distort layouts whose shape carries meaning, such as grid or sequential layouts. — [KeyLines Combos docs](https://developers.cambridge-intelligence.com/docs/keylines/combos)
- Layout scope: `chart.layout()` and `chart.arrange()` position the combo nodes but not the items inside open combos; `chart.combo().arrange()` handles those. `chart.expand()` arranges new or changed combo contents by default, and `combo().transfer()` arranges by default unless given `arrange: 'none'`. — [KeyLines Combos docs](https://developers.cambridge-intelligence.com/docs/keylines/combos)
- Combo links: links between a combo's contents and outside nodes merge into one combo link ("links combine where possible to decrease density of visualized connections"). By default the combo link takes the colour of a link it contains; it can be restyled with `defaultStyles.comboLinks` (for example `ls: "dashed"`). `chart.combo().reveal(linkIds)` shows the underlying links, and an empty array clears them. — [KeyLines Combos docs](https://developers.cambridge-intelligence.com/docs/keylines/combos); [KeyLines Combos API](https://developers.cambridge-intelligence.com/api/keylines/combos)
- `chart.layout(name, options)`: `name` defaults to `'organic'`. Other defaults: `animate: true`, `time: 700` ms, `easing: 'cubic'` (the only alternative is `'linear'`), `fit: true`, `mode: 'full'` (`'adaptive'` runs "a short, slight adjustment"), `consistent: false` (applies to lens, organic, structural and standard), `packing: 'circle'`, `tightness: 5`, and `fixed` takes an array of pinned node ids. — [KeyLines Chart API](https://developers.cambridge-intelligence.com/api/keylines/chart)
- `chart.arrange(name, items, options)` (grid, circle or radial): `animate: true`, `time: 700`, `fit: false`, `position: 'average'`. — [KeyLines Chart API](https://developers.cambridge-intelligence.com/api/keylines/chart)
- `chart.animateProperties(items, options)`: `time: 1000`, `easing: 'linear'`, `queue: true` (it waits for earlier queued animations). — [KeyLines Chart API](https://developers.cambridge-intelligence.com/api/keylines/chart)
- `chart.expand(items, options)`: `animate: true`, `time: 1000`. Its nested layout defaults differ from `chart.layout()`: `consistent: true`, `fit: false`, `fix: 'adaptive'`, `packing: 'adaptive'`, `easing: 'cubic'`. In other words, adding data defaults to keeping existing positions and not jumping the camera. — [KeyLines Chart API](https://developers.cambridge-intelligence.com/api/keylines/chart)
- A KeyLines selection demo runs an organic layout with `mode: 'adaptive'`, `time: 500`, `animate: true` after showing or hiding items. The time bar docs use the same pattern with 1000 ms. — [selections demo source](https://keylines.cambridge-intelligence.com/source-selections.js.htm); [KeyLines time bar docs](https://developers.cambridge-intelligence.com/docs/keylines/time-bar)
- A demo runs the initial layout with `chart.layout("organic", { animate: false })`, which avoids motion on first load. — [KeyLines animation example](https://developers.cambridge-intelligence.com/examples/keylines/animation)
- The Arranging IT Networks demo calls open and close inside a toggle handler and runs inner and outer `arrange` with animation turned off. — [arrangingitnetworks demo source](https://keylines.cambridge-intelligence.com/source-arrangingitnetworks.js.htm)
- Leaflet (map) mode does not support combo open, close or arrange; open combos are closed when the map is shown. — [KeyLines Leaflet integration](https://developers.cambridge-intelligence.com/docs/keylines/leaflet-integration)

### Inferences
- KeyLines uses a duration hierarchy: about 250 ms for local, structural toggles (a combo opens or closes); 500 to 700 ms for global relayouts; about 1000 ms when new items enter (expand). Fovica could use the same tiers: a short tween for lighting up or collapsing a cluster, a longer one for a full regroup.
- `expand` defaults to `consistent: true` plus `fix: 'adaptive'` plus `fit: false`. That is a vendor-chosen default for preserving the mental map: when data arrives, existing nodes barely move and the camera stays put.
- Combo arrangement and the global layout are separate passes. The global layout treats a combo as one node, so the inner arrangement and the outer layout can animate on their own. This is a natural "stage" boundary.

### Gaps
- ReGraph's combos doc URL returned 404. I did not confirm ReGraph's equivalent props (for example `combine`, `animation: { animate, time }`) or their defaults. ReGraph is the React wrapper over the same engine, so the timings are likely similar, but that is unverified.
- No KeyLines page I read says whether nodes fly into the combo centre during `combine`, or whether combo links fade or tween.
- I found no dedicated Cambridge Intelligence post on animation timing rationale (see section 6).

## 2. yWorks yFiles: animated layout morphing, folding, incremental layout

### Takeaway
yFiles animates layout changes as a morph from the old geometry to the new one through `LayoutExecutor` / `applyLayoutAnimated`, with an explicit duration and optional viewport animation and easing. For folding, yWorks' stated principle is that expanding or collapsing should only disturb the local area, using incremental, from-sketch layouts so positions stay stable across repeated open and close cycles.

### Cited Findings
- `graphComponent.applyLayoutAnimated(...)` is asynchronous and returns a Promise that resolves after both the calculation and the animation finish. The guide's example passes `TimeSpan.fromMilliseconds(250)`. It zooms the viewport to fit the graph bounds, and for other settings the guide recommends `LayoutExecutor`. — [yFiles: Applying an Automatic Layout](https://docs.yworks.com/yfiles-html/dguide/layout-applying_a_layout/)
- `LayoutExecutor` properties: `animationDuration` ("A duration of 0 disables the animation"), `animateViewport` (animate panning and zooming), `easedAnimation` (whether to use eased animation), `updateContentBounds`. Aborting through the `AbortSignal` skips the rest of the animation and shows the result immediately. — [yFiles: Applying an Automatic Layout](https://docs.yworks.com/yfiles-html/dguide/layout-applying_a_layout/)
- `LayoutExecutorAsync` (Web Worker) gives the default animation duration as `TimeSpan.ZERO`, so there is no animation unless it is set. The older Flex docs give `animateViewport` a default of `false`. HTML defaults for `animateViewport` and `easedAnimation` were not confirmed. — [yFiles LayoutExecutorAsync API](https://docs.yworks.com/yfiles-html/api/LayoutExecutorAsync); [yFiles Flex LayoutExecutor](https://docs.yworks.com/yfilesflex/doc/api/layout/com/yworks/graph/model/LayoutExecutor.html)
- Morphing: the executor can show "a smooth animation that shows the transformation from the graph's original layout to the newly calculated one." — [yFiles Flex Layout Morphing](https://docs.yworks.com/yfilesflex/doc/dguide-layout/morphing.html)
- Folding is grouping plus collapse and expand. A collapsed group becomes a "folder" node, and the API is `graph.foldingView` (`expand`, `collapse`, `isExpanded`). — [yFiles folding guide](https://docs.yworks.com/yfiles-html/dguide/folding/)
- Guidance from the "Collapsing groups in diagrams" page:
  - Expanding or collapsing should only affect "the particular area of the diagram to which the expanded or collapsed groups belong."
  - On collapse, freed space should be removed "without altering the positions of the remaining elements."
  - "The arrangement is stable after the subsequent opening and closing of the groups."
  - Expand or collapse so the clicked button stays under the cursor.
  - An incremental layout "inserts new elements into an existing diagram without re-arranging its existing elements."
  — [yFiles how-to: Collapsing groups](https://www.yfiles.com/resources/how-to/collapsing-groups-in-diagrams)
- Demos:
  - Folding With Layout runs a layout automatically when a group opens or closes, to fill or clear space.
  - Hierarchical Nesting (Incremental) lazy-loads children on first expansion, marks them incremental, and uses from-sketch mode to stay close to the previous arrangement.
  - Folding With Merged Edges merges edges into folder nodes.
  — [Folding With Layout demo](https://yfiles.com/demos/layout/foldingwithlayout/); [Hierarchical Nesting (Incremental) demo](https://live.yworks.com/demos/layout/hierarchical-nesting-incremental/); [Folding With Merged Edges demo](https://live.yworks.com/demos/application-features/folding/)
- The Group Node Style demo animates the expand/collapse icon itself (SVG rendering). — [Group Node Style demo](https://www.yfiles.com/demos/style/group-node-style/)

### Inferences
- yFiles separates calculation from presentation: compute the final layout, then tween every element linearly or eased from old to new geometry. This is the same pattern as GSAP tweening toward precomputed target positions, which Fovica already uses.
- The "button stays under the cursor" rule is the yFiles version of anchoring the camera to the point of interaction.

### Gaps
- I could not confirm default values for `LayoutExecutor.animationDuration`, `animateViewport` or `easedAnimation` in yFiles for HTML 3.x (the HTML API page did not render for the fetcher).
- No yFiles page I read describes the frame-by-frame look of a collapse animation (for example whether children shrink into the folder node or fade).

## 3. Linkurious Ogma: node grouping, edge grouping, transformation and layout animation

### Takeaway
Ogma models grouping as a "transformation" (`addNodeGrouping`, `addEdgeGrouping`) that can be animated. In 6.x, the animation duration and easing are set globally through `ogma.transformations.setAnimation`, with a per-transformation `animates` flag. Ogma layouts tween with defaults of `duration: 300` and `easing: 'cubicIn'`, and skip label drawing while they run.

### Cited Findings
- `NodeGroupingOptions` (latest):
  - `animates`: whether to animate grouping.
  - `groupIdFunction`: nodes with the same id are grouped; `undefined` excludes a node.
  - `nodeGenerator`: builds the meta-node; "cluster coordinates are computed automatically."
  - `showContents(metaNode)`: open or closed, re-evaluated on every transformation update.
  - `padding`: space around shown contents.
  - `onGroupUpdate(metaNode, subNodes, isOpen)`: returns a promise or positions for the sub-layout of an open group.
  - `restorePositions`: when grouping is disabled, nodes go back around the meta-node's position.
  - `groupEdges` and `edgeGenerator`: merge parallel edges with a meta-node end.
  - `groupSelfLoopEdges`, `separateEdgesByDirection`, `showMetaEdges` (default `true`), `selector`, `enabled`.
  — [Ogma NodeGroupingOptions](https://doc.linkurious.com/ogma/latest/api/types/nodegroupingoptions.html)
- Version history of transformation timing:
  - Ogma 4.6: `toggle([duration])`, `enable` and `disable` took a duration in ms, default 0.
  - Ogma 5.3: grouping had a `duration` option, "played once after the creation of the group."
  - Ogma 6.0: per-transformation `duration` and `easing` were removed. "Transformations have a new param: `animates`, if set to false, it acts as the `duration:0` from previous versions." Global timing is set with `ogma.transformations.setAnimation({ duration, easing })`; the guide's example uses `250` and `'quadraticInOut'`.
  - The current docs version is 6.1.1.
  — [Ogma 4.6 Transformation API](https://doc.linkurious.com/ogma/4.6/api/transformation.html); [Ogma 5.3 NodeGroupingOptions](https://doc.linkurious.com/ogma/5.3/api/types/nodegroupingoptions.html); [Ogma migration guides](https://doc.linkurious.com/ogma/latest/migration-guides/)
- Destroying a transformation over time: in 5.1, `destroy(duration)` does not animate if the transformation is not last in the stack, because transformations apply in sequence. — [Ogma 5.1 Transformation API](https://doc.linkurious.com/ogma/5.1/api/transformation.html)
- `LayoutOptions` defaults: `duration: 300`, `easing: 'cubicIn'`, `continuous: false` (true renders intermediate steps), `skipTextDrawing: true` (labels are not drawn during layout), `useWebWorker: true`, `locate: false`, plus `nodes` (lay out a subset only), `onSync` and `onEnd`. — [Ogma LayoutOptions](https://doc.linkurious.com/ogma/latest/api/types/layoutoptions.html)
- Ogma's easing names: `linear`, `quadraticIn`, `quadraticOut`, `quadraticInOut`, `cubicIn`, `cubicOut`, `cubicInOut`. — [Ogma Easing type](https://doc.linkurious.com/ogma/latest/api/types/easing.html)

### Inferences
- Ogma hides labels during layout motion by default (`skipTextDrawing: true`), a vendor default that treats moving text as noise. Fovica could fade cluster and node labels out during a regroup tween and back in once it settles.
- `restorePositions` (ungrouped nodes come back "around" the meta-node) is a mental-map device: children expand outward from where the group was rather than teleporting.
- The `'cubicIn'` default for layouts is unusual, since ease-in starts slowly and ends abruptly. For UI motion, `cubicInOut` or `cubicOut` is the more common choice. That is my inference, not an Ogma recommendation.

### Gaps
- I did not find the defaults for `ogma.transformations.setAnimation` (only the example values 250 and `quadraticInOut`), or `EdgeGroupingOptions` details.
- No Ogma doc I read describes the visual path of a grouping animation, for example whether children converge on the meta-node centroid.

## 4. Other products: GoJS, Cytoscape.js, sigma.js and graphology, vis-network, Neo4j Bloom, Kumu, Gephi, and others

### Takeaway
GoJS has the most explicit built-in grouping animation: on collapse, children shrink and move into the group (600 ms, EaseInOutQuad). Cytoscape.js handles it through extensions (expand-collapse at 1000 ms with a fisheye push and an optional incremental relayout; fcose at 1000 ms with incremental `randomize: false`). Sigma provides a minimal `animateNodes` tween (150 ms, quadraticInOut). vis-network and Gephi rely on live physics rather than tweened transitions.

### Cited Findings
**GoJS**
- `AnimationManager.duration` defaults to 600 ms. `isEnabled` defaults to `true`, and `isInitial` is `false` as of 4.0. — [GoJS AnimationManager](https://gojs.net/latest/api/symbols/AnimationManager.html)
- `canStart(reason)` reasons: "Collapse SubGraph", "Expand SubGraph", "Collapse Tree", "Expand Tree", "Scroll To Part", "Zoom To Fit", "Model", "Layout", "Trigger". Returning false for a reason disables the default animation for that case only. — [GoJS AnimationManager](https://gojs.net/latest/api/symbols/AnimationManager.html)
- `Animation.easing` defaults to `Animation.EaseInOutQuad`. Built-in easings are `EaseLinear`, `EaseInOutQuad`, `EaseInQuad`, `EaseOutQuad`, `EaseInExpo` and `EaseOutExpo`. An animation's duration is `NaN` by default, meaning it inherits the 600 ms. `isViewportUnconstrained: true` lets objects leave the viewport during animation without triggering scrollbars. — [GoJS Animation](https://gojs.net/latest/api/symbols/Animation.html)
- What animates: a layout animates "all changed node positions." Collapse SubGraph "animates the collapsing nodes by 'disappearing' them, animating their scales and positions into their group". Expand reverses this. `AnimationTrigger` start conditions are `TriggerStart.Immediate`, `TriggerStart.Bundled` (joins the default animation at the end of the transaction) and `TriggerStart.Default`. — [GoJS Animation intro](https://gojs.net/latest/intro/animation.html)

**Cytoscape.js and extensions**
- cytoscape.js-expand-collapse defaults:
  - Motion: `animate: true`, `animationDuration: 1000`, `fisheye: true` (the view is adjusted with a fisheye effect after the change), `layoutBy: null`. The README recommends a layout with `randomize: false`, such as cose-bilkent or fcose, for incremental relayout.
  - Edges and cues: `groupEdgesOfSameTypeOnCollapse: false`, `allowNestedEdgeCollapse: true`, `cueEnabled: true`, `expandCollapseCuePosition: 'top-left'`, `undoable: true`. Collapsed nodes get the `cy-expand-collapse-collapsed-node` class, and edges to them become meta edges.
  — [cytoscape.js-expand-collapse README](https://github.com/iVis-at-Bilkent/cytoscape.js-expand-collapse)
- cytoscape-fcose defaults:
  - Motion and viewport: `animate: true`, `animationDuration: 1000`, `animationEasing: undefined`, `fit: true`, `padding: 30`.
  - Layout quality: `quality: 'default'`, `randomize: true`, `initialEnergyOnIncremental: 0.3`. Setting `randomize: false` (incremental, starting from current positions) requires `quality: 'proof'` per the README.
  - Constraints and packing: `fixedNodeConstraint`, `alignmentConstraint` and `relativePlacementConstraint` (all `undefined`), `packComponents: true`, `tile: true`.
  — [cytoscape-fcose README](https://github.com/iVis-at-Bilkent/cytoscape.js-fcose)
- Layout extensions (klay, elk) list the shared layout options `animate`, `animationDuration: 500`, `animationEasing: undefined` and `animateFilter` (a per-node function; non-animated nodes jump immediately at layout start). I did not confirm these against the core Cytoscape.js docs (that fetch was truncated). — [cytoscape-klay on npm](https://www.npmjs.com/package/cytoscape-klay); [cytoscape-elk README](https://cdn.jsdelivr.net/npm/cytoscape-elk@2.2.0/README.md)

**sigma.js (v3) and graphology**
- `animateNodes(graph, targets, opts, callback?)` returns a cancel function. Defaults are `duration: 150` and `easing: "quadraticInOut"`; easing accepts a name or a custom function. `quadraticIn`, `quadraticOut` and `quadraticInOut` are exported from utils. The official typedoc confirms the signature and easings; the defaults come from a mirrored copy of the source, so treat them as indicative. — [sigma utils typedoc](https://www.sigmajs.org/docs/typedoc/sigma/src/utils); [sigma v4 AnimateOptions](https://v4.sigmajs.org/api/sigma/utils/interfaces/animateoptions/); [mirrored animate.ts](https://gitfront.io/r/user-1520005/3GEr6tq4S43t/ssi-patterns/blob/ssi-pattern-connections-visualization/src/utils/animate.ts)
- A sigma v4 API page exists (v4.sigmajs.org), so sigma 4 appears to be current or upcoming in 2026; check which major version applies. — [sigma v4 AnimateOptions](https://v4.sigmajs.org/api/sigma/utils/interfaces/animateoptions/)

**vis-network**
- Physics stabilization defaults: `stabilization.enabled: true`, `iterations: 1000`, `updateInterval: 50`, `onlyDynamicEdges: false`, `fit: true`. Solver `barnesHut`, `minVelocity: 0.1`, `maxVelocity: 50`, `timestep: 0.5`, `adaptiveTimestep: true`. Stabilization runs before the first draw, so the user does not see the settling. — [vis-network physics docs](https://visjs.github.io/vis-network/docs/network/physics.html)
- Clustering: `network.clusterByConnection(nodeId, options)` and `network.openCluster(nodeId, { releaseFunction })`. `releaseFunction` receives the cluster position and the contained nodes' positions and returns new positions. Without it, released nodes are placed at the cluster's position, and the physics then spreads them apart (the spreading is my inference from how physics works, not stated in the source). — [vis-network Network.d.ts 9.1.9](https://cdn.jsdelivr.net/npm/vis-network@9.1.9/declarations/network/Network.d.ts); [vis clustering docs (2015 era)](https://git.jrtechs.net/jrtechs/jrtechs-vis/raw/commit/0d03373eb5e5a80ab0db227f942bd3b652bdba59/docs/network/clustering.html)

**Neo4j Bloom / Explore**
- The Bloom scene defaults to a force-based layout. "Force-based layout 1" is GPU-accelerated and compact, and "Force-based layout 2" is slower and more spread out. Bloom is built on NVL (Neo4j Visualization Library). A release dated 2 November 2026 adds "advanced clustering" to Force-based layout 1, with no details on its animation. — [Bloom scene interactions](https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/bloom-scene-interactions/); [Neo4j NVL blog](https://neo4j.com/blog/graph-database/neo4j-graph-visualization-library/); [Bloom release notes, 2 Nov 2026](https://neo4j.com/?p=435290)
- A user reports the Bloom layout "jiggles for a couple of seconds" with rapid rearrangement and then stops. — [Neo4j community thread](https://community.neo4j.com/t/how-to-make-force-based-layout-continue-running-on-large-graph/61920)

**Kumu**
- Kumu's force-directed maps can be "jiggly" for seconds or minutes after opening on large data. The FAQ recommends pausing movement or fixing (pinning) elements, with a map-level default of fixed or floating. Tuning is done through `layout-gravity`, `layout-particle-charge`, `connection-length` and `connection-strength`. A remove-overlap action moves elements to new positions, which you then save. — [Kumu FAQ: keep elements from moving](https://docs.kumu.io/frequently-asked-questions/how-do-keep-elements-from-moving); [Kumu force-directed guide](https://docs.kumu.io/guides/layouts/force-directed); [Kumu remove overlap](https://docs.kumu.io/guides/layouts/remove-overlap)

**Gephi (contrast)**
- ForceAtlas2 is continuous by design: "Our layout stops exclusively at the user's request." Its authors chose homogeneous forces partly because otherwise "the motion of the network during the layout is not as fluid and it impacts the user experience." Live spatialization is a core Gephi feature, but there are no tweened transitions between layouts or groupings. — [ForceAtlas2 paper (PLoS ONE 2014)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4051631/)

### Inferences
- There are two motion philosophies:
  - Tweened (KeyLines, yFiles, GoJS, Ogma, Cytoscape layouts with `animate: true`, sigma `animateNodes`): compute the final positions, then interpolate with a fixed duration and easing.
  - Live physics (vis-network, Kumu, Bloom, Gephi): the simulation itself is the animation.

  Tweened motion is deterministic and bounded in time. Live physics produces the "jiggle" that users of Kumu and Bloom report as noise. Fovica's GSAP approach is in the tweened camp, which matches the commercial SDKs.
- Default durations cluster around 150 to 300 ms for micro-changes (sigma 150, KeyLines combos 250, Ogma 300) and 600 to 1000 ms for structural relayouts (GoJS 600, KeyLines layout 700, KeyLines expand, fcose and expand-collapse 1000).
- GoJS's collapse (children scale down while moving into the group) is the clearest documented "fold into parent" motion, and a good model for collapsing a Fovica cluster into its label or hub.

### Gaps
- Graph Commons, Polinode, InfraNodus and Tom Sawyer Perspectives: I found no documentation on their grouping or regrouping animation within the search budget. Treat these as unresearched, not as having no animation.
- I did not confirm the core Cytoscape.js `ele.animate()` / `cy.animate()` default duration or easing names.
- vis-network's current docs on cluster open and close animation were not retrieved.

## 5. How products keep the picture stable while things move

### Takeaway
The recurring techniques are:
- incremental or "consistent" layout that starts from current positions (KeyLines `consistent`, `mode: 'adaptive'`, `fix: 'adaptive'`; fcose `randomize: false`; yFiles from-sketch / incremental);
- pinning (`fixed`, `fixedNodeConstraint`, Kumu fixed elements);
- local-only adaptation (KeyLines `adapt`, yFiles "only the affected area");
- hiding labels during motion (Ogma `skipTextDrawing`);
- staging (inner combo arrange separate from the outer layout; GoJS bundling).

I found no documented ghosting of old positions in these products.

### Cited Findings
- KeyLines: `chart.layout` has `consistent` (lens, organic, structural, standard), `fixed: [ids]`, and `mode: 'adaptive'` ("a short, slight adjustment"). `chart.expand`'s default layout is `consistent: true`, `fix: 'adaptive'`, `fit: false`. — [KeyLines Chart API](https://developers.cambridge-intelligence.com/api/keylines/chart)
- KeyLines `adapt: 'all' | 'inCombo' | 'none'` pushes or pulls neighbours only when a combo changes size; creating a combo moves nothing else. — [KeyLines Combos docs](https://developers.cambridge-intelligence.com/docs/keylines/combos)
- yFiles: affect only the local area; on collapse, remove space without moving the rest; keep arrangements stable across repeated toggles; keep the clicked button under the cursor; use incremental and from-sketch layout. — [yFiles how-to: Collapsing groups](https://www.yfiles.com/resources/how-to/collapsing-groups-in-diagrams); [Hierarchical Nesting (Incremental) demo](https://live.yworks.com/demos/layout/hierarchical-nesting-incremental/)
- fcose: `randomize: false` starts from existing positions (incremental, `quality: 'proof'`), with constraint options (`fixedNodeConstraint`, `alignmentConstraint`, `relativePlacementConstraint`). — [cytoscape-fcose README](https://github.com/iVis-at-Bilkent/cytoscape.js-fcose)
- Ogma: `skipTextDrawing: true` during layout; `nodes` restricts a layout to a subset; `restorePositions` returns ungrouped nodes around the meta-node. — [Ogma LayoutOptions](https://doc.linkurious.com/ogma/latest/api/types/layoutoptions.html); [Ogma NodeGroupingOptions](https://doc.linkurious.com/ogma/latest/api/types/nodegroupingoptions.html)
- Cytoscape layout `animateFilter` lets some nodes jump while others animate (documented in extension READMEs). — [cytoscape-elk README](https://cdn.jsdelivr.net/npm/cytoscape-elk@2.2.0/README.md)
- vis-network `stabilization` precomputes up to 1000 iterations before showing the graph, hiding the settling phase. `onlyDynamicEdges: true` freezes nodes. — [vis-network physics docs](https://visjs.github.io/vis-network/docs/network/physics.html)
- Kumu: pin elements or pause movement to stop the jiggle. — [Kumu FAQ](https://docs.kumu.io/frequently-asked-questions/how-do-keep-elements-from-moving)
- Academic grounding: the goals of animating between layouts are preserving the user's mental map and communicating structural change. — [Cambridge Intelligence search surfaced: "Movement as an Aid to Understanding Graphs", Univ. of Kent](https://www.cs.kent.ac.uk/pubs/2003/1653/content.pdf) (not read in full)

### Inferences
- A staged sequence for Fovica, assembled from these documented pieces and not taken from any single product's documentation:
  1. Fade or hide labels and secondary edges.
  2. Collapse or arrange inside the cluster (short, about 250 ms).
  3. Move clusters as rigid units (about 600 to 700 ms, ease-in-out).
  4. Restore labels and edges.
- Pinning the clusters that are not involved (KeyLines `fixed`, fcose `fixedNodeConstraint`) is the cheapest stability guarantee. With about 10 named clusters, moving only the target cluster and its direct neighbours fits yFiles' "affect only the local area" rule.
- Edges during motion: none of the docs I read describes fading edges explicitly, beyond Ogma skipping text. Libraries that redraw every frame recompute straight edges from the moving endpoints, so edges simply follow their nodes.

### Gaps
- I found no product that documents "ghosting" (drawing old positions faintly) for grouping transitions.
- I found no documented explicit edge fade during layout tweens in these libraries.

## 6. Praised animation, and vendor rationale for why animation matters

### Takeaway
Vendor rationale is mostly qualitative. Cambridge Intelligence says animation builds trust by showing filtering and layout steps, and calls for "clean animations" when grouping and ungrouping, while warning against overdoing it. yWorks frames it as preserving the mental map. I found no independent reviews that specifically praise any product's grouping animation.

### Cited Findings
- Cambridge Intelligence's UX article argues for showing filtering and layout steps rather than doing them invisibly, because showing them reassures users that results are accurate. It names animation as "a great way to do this" and says a good UI lets cases group and ungroup logically through clean animations. It also mentions a Figma Design Kit with example combo expand and collapse interactions. — [CI: Graph visualization UX](https://cambridge-intelligence.com/blog/designing-intuitive-data-experiences-with-graph-visualizations/)
- Cambridge Intelligence also says animation adds a lot of value but that it is "possible to go overboard" (search snippet; the source page was not opened). — [CI blog search result](https://cambridge-intelligence.com/getting-the-perfect-look-and-feel-for-your-network-visualizations/)
- Combos are described as a way to "declutter" visualizations: closed combos show the bigger picture, and leaf nodes can be grouped and opened on demand. — [CI: Graph visualization at scale](https://cambridge-intelligence.com/blog/visualize-large-networks/); [CI: Combos](https://cambridge-intelligence.com/combos/)
- yWorks' rationale for folding is to minimise disruption to the user's mental map, with stable arrangements across toggles. — [yFiles how-to: Collapsing groups](https://www.yfiles.com/resources/how-to/collapsing-groups-in-diagrams)
- ForceAtlas2's authors treat fluid motion as a user-experience requirement. — [ForceAtlas2 paper](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4051631/)
- Negative user signal: Bloom and Kumu users describe settling as "jiggly" and ask how to stop or control it. — [Neo4j community](https://community.neo4j.com/t/how-to-make-force-based-layout-continue-running-on-large-graph/61920); [Kumu FAQ](https://docs.kumu.io/frequently-asked-questions/how-do-keep-elements-from-moving)

### Inferences
- The vendor message comes down to two points. Animation is justified when it explains a change (where things went), not as decoration. Long or uncontrolled settling (physics jiggle) is perceived as a defect. Short bounded tweens plus stable positions fit Fovica's "measured" design direction.

### Gaps
- I found no G2 or Capterra reviews, case studies or user quotes that specifically praise grouping animation in KeyLines, ReGraph, yFiles, Ogma or GoJS.
- I found no vendor-published research or A/B data on optimal transition durations for graph regrouping.
