# Node presentation in graph, knowledge-graph and board apps: keeping a dense graph readable

Scope note: these notes cover how real products and libraries present individual nodes (level of detail, size, labels, thumbnails, focus) and what research says. Coverage is uneven. Library docs (sigma.js, Cosmograph, Cytoscape.js, d3-force, Graphistry) and Obsidian/Kumu/ForceAtlas2 were verified from primary sources. Heptabase, TheBrain, Muse, Are.na, Milanote, Eagle, XMind, MindNode, Linkurious/Ogma, Nomic Atlas and the Google Arts & Culture t-SNE map were NOT verified in this pass (tool-call budget); see the Gaps sections. Anything not backed by a link is marked as inference.

## 1. Semantic zoom and level of detail (what a node shows at each zoom)

### Takeaway
The verified libraries do not switch node representation at fixed zoom steps (dot, then icon, then card). They scale nodes sublinearly with zoom, and they gate labels on rendered pixel size plus a screen-space density budget. Discrete "dot to thumbnail" switching is a product-level choice, and no product doc found here states thresholds. Obsidian's one documented LOD control is the "Text fade threshold" slider.

### Cited Findings
- sigma.js (v3 source, `settings.ts`): nodes do not grow linearly with zoom. `zoomToSizeRatioFunction` defaults to `Math.sqrt`, so a node's on-screen size grows with the square root of the zoom factor. `itemSizesReference` defaults to `"positions"` (alternative `"screen"`), `autoRescale` defaults to `true`, and `minCameraRatio`/`maxCameraRatio` default to `null` (unbounded). Zoom animation: `zoomingRatio` 1.7, `zoomDuration` 250 ms, `doubleClickZoomingRatio` 2.2, `doubleClickZoomingDuration` 200 ms. — [sigma.js settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)
- sigma.js performance switches: `hideLabelsOnMove` defaults to `false` (when true, labels are hidden while the camera moves), `renderLabels` defaults to `true`, `renderEdgeLabels` defaults to `false`. — [sigma.js settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)
- Cytoscape.js: the old viewport-LOD options `hideEdgesOnViewport`, `textureOnViewport` and `motionBlur` (all default `false`) are now described as "largely moot, as a result of performance enhancements". `pixelRatio` defaults to `'auto'`, and setting `1.0` is recommended for performance. — [Cytoscape.js docs](https://js.cytoscape.org/)
- Cytoscape.js has a per-element style property, `min-zoomed-font-size`: below that effective on-screen font size, the label is not drawn. One user report describes label-only children becoming invisible at low zoom because of it. The official default was not retrieved. — [tessl mirror of Cytoscape styling docs](https://tessl.io/registry/tessl/npm-cytoscape/files/docs/styling-system.md)
- Obsidian graph view, Display group: "Arrows", "Text fade threshold" ("sets the transparency of note name text"), "Node size", "Link thickness" and "Animate" (a time-lapse of notes in creation order). The help page lists no numeric defaults. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Neo4j Bloom: "The size of the text on nodes is dynamic in relation to the size of the node", and captions are styled in the legend panel's Text tab (font size, bold, italic, underline, placement). A user report on Bloom 2.11 says property values are not displayed "until I zoom in". This suggests zoom-gated captions, but no documented threshold was found. — [Neo4j Aura Explore styling](https://neo4j.com/docs/aura/explore/explore-visual-tour/styling/); [Bloom scene interactions](https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/bloom-scene-interactions/)
- Miro: no source confirms that cards collapse to placeholders when zoomed out. A user with about 6,000 objects says performance suffers only "when I zoom out and all of the objects need to be painted". Miro's guidance is to downscale high-resolution images and convert PDFs to PNG/JPG. — [Miro community](https://community.miro.com/ask-the-community-45/which-type-of-objects-affect-performance-the-most-5094); [Miro help](https://help.miro.com/hc/articles/360013588560)
- PixPlot (Yale DHLab) renders tens of thousands of images with WebGL. It offers several layouts (UMAP, a rasterfairy grid, date-based) with animated transitions between layout views. — [Yale DHLab PixPlot](https://dhlab.yale.edu/projects/pixplot); [libraries.io pixplot](https://libraries.io/pypi/pixplot)

### Inferences
- The common pattern is continuous scaling plus gating, not discrete switching. Size grows as sqrt(zoom), and labels and detail appear once their rendered pixel size crosses a threshold. For Fovica's dot-to-thumbnail switch, this suggests keying on the node's rendered pixel size (for example, show the thumbnail once the node is at least N px on screen), not on the raw zoom level. A cross-fade avoids popping.
- Since sigma.js scales with sqrt(zoom), zooming in 4x makes a node only 2x larger on screen while the space between nodes grows 4x. Zooming in therefore opens up room, which is the mechanism that relieves congestion. Fovica could use the same sublinear size curve for thumbnails.
- From general product knowledge, not verified here: tools such as Heptabase, Miro and FigJam render simplified cards or images at low zoom for performance. Treat this as unconfirmed.

### Gaps
- No documented zoom thresholds were found for Obsidian, Kumu, Bloom, Linkurious/Ogma, TheBrain, Heptabase, Muse, Miro/FigJam, XMind or MindNode.
- No source was retrieved on whether Obsidian's text fade is animated, or on what its slider units mean.
- The Cytoscape.js default for `min-zoomed-font-size` was not retrieved (the official style section was truncated in fetches).

## 2. Node sizing (degree or centrality, fixed, or user-set)

### Takeaway
Obsidian hard-codes size by link count, with only a global "Node size" multiplier. Gephi, Kumu, Graphistry and Cosmograph let size map to any attribute. Degree sizing makes hubs prominent and helps label priority, because label engines rank by size. The cost is that it takes space and attention from leaf nodes and can mislead when degree is not meaningful.

### Cited Findings
- Obsidian: "the more nodes that reference a note, the bigger it gets". The size is not user-mappable in the core plugin, and the "Node size" slider scales all nodes. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- ForceAtlas2 weights repulsion by (degree + 1) "to bring poorly connected nodes closer to very connected nodes", and the +1 "ensures that even nodes with a degree of zero still have some repulsion force". Degree therefore shapes spacing as well as size. — [Jacomy et al. 2014, PLOS ONE](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0098679)
- Graphistry: `pointSize` is a global multiplier (range 0.1–10, default 1.0, from a third-party reference), separate from per-node size encodings set with `encode_point_size`. — [skills.sh pygraphistry reference](https://skills.sh/graphistry/graphistry-skills/pygraphistry-visualization); [pygraphistry size encodings](https://pygraphistry.readthedocs.io/en/0.35.0/demos/more_examples/graphistry_features/encodings-sizes.html)
- Cosmograph: `pointSize` is deprecated in favour of `pointDefaultSize`, and size can also map to a column (it has a size legend component). — [Cosmograph labels docs](https://cosmograph.app/docs-lib/features/labels/); [Cosmograph size legend config](https://cdn.jsdelivr.net/npm/@cosmograph/cosmograph@2.3.2/components/legends/size/config.d.ts)
- In sigma.js, node size directly drives label priority: within each grid cell, larger nodes win (see section 3). — [sigma.js labels.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/core/labels.ts)
- A blog critique says Obsidian's built-in view "treats all connections equally by default". — [digitalbiztalk](https://digitalbiztalk.com/article/when-your-obsidian-graph-view-becomes-unusable-a-15k-note-reality-check)

### Inferences
- For an image-reference library, degree on a similarity or shared-trait graph mostly reflects how generic an image is: hubs are the images that share many traits. Sizing by degree would enlarge the least distinctive images. Equal thumbnail size, with emphasis reserved for selection, query hits or user pins, is probably better for Fovica. If size has to carry meaning, use a small range (for example 1x to 1.5x) so thumbnails stay comparable.
- Variable sizes interact with overlap removal: big nodes need more clearance (Noverlap's `ratio`, ForceAtlas2's adjustSizes).

### Gaps
- No Kumu size-by syntax or defaults were retrieved; the Kumu views page did not cover it.
- No empirical study comparing degree sizing with uniform sizing for comprehension was found in this pass.

## 3. Labels: which show, how collisions are resolved, fading

### Takeaway
sigma.js has the clearest documented algorithm. It lays a screen-space grid, keeps the largest nodes per cell up to a density budget, and draws a label only when its node renders at 6 px or more. Highlighted or hovered nodes and their edges always get labels. Cosmograph caps labels at about 30 "dynamic" (evenly spread on screen) plus about 30 "top" labels. Gephi's Label Adjust moves nodes so labels stop overlapping, while Noverlap ignores labels.

### Cited Findings
- sigma.js defaults: `labelDensity` 1, `labelGridCellSize` 100 (px), `labelRenderedSizeThreshold` 6 (px of rendered node size), `labelPixelSnapping` true, `labelPickingPadding` 10, `nodeLabelEvents` false, `edgeLabelAnchors` "nodeLabels". — [sigma.js settings.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/settings.ts)
- sigma.js label grid algorithm (source `core/labels.ts`):
  - Candidates are placed in grid cells of `cellSize`.
  - Within a cell they are sorted by size (larger first), with ties broken by key ("First we compare by size").
  - Each cell shows `ceil(density / cameraRatio²)` labels, so more labels appear as you zoom in.
  - Only cells inside the viewport are visited.
  - Edge-label rule: "An edge label shows when an extremity is highlighted or hovered, or when both extremities show theirs."
  — [sigma.js labels.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/core/labels.ts)
- Cosmograph:
  - `showDynamicLabels` (default true) labels "evenly distributed points that are currently visible on the screen", capped by `showDynamicLabelsLimit` (default 30).
  - `showTopLabels` labels the top points by a chosen metric, with `showTopLabelsLimit` default 30. Its own default is `true` in current docs but `false` in the classic docs (conflict between doc versions).
  - `showHoveredNodeLabel` is a separate switch, and `showLabelsFor` forces specific labels.
  — [Cosmograph labels docs](https://cosmograph.app/docs-lib/features/labels/); [LabelsCosmographConfig](https://cosmograph.app/docs-lib/api/internal/interfaces/LabelsCosmographConfig/); [classic docs](https://classic.cosmograph.app/docs/cosmograph/Cosmograph%20Library/Cosmograph)
- Graphistry URL parameters: `showLabels` (default true per the prod docs) and `labelOpacity` (0–1, default 1.0, from a third-party reference). — [Graphistry REST URL docs](https://graphistry.infra-prod.blackbird.ai/docs/api/1/rest/url); [skills.sh reference](https://skills.sh/graphistry/graphistry-skills/pygraphistry-visualization)
- Obsidian: "Text fade threshold" controls the transparency of note-name text. Hovering a node highlights its connections. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Gephi Label Adjust is run after the main layout and moves nodes so labels do not overlap. A common recipe is Label Adjust first, then Noverlap. One commenter found Label Adjust unappealing when a few nodes lie far away. — [Stack Overflow via kiwix mirror](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/12721535/avoid-label-overlapping-in-gephi); [Gephi wiki: How to layout a graph](https://github.com/gephi/gephi/wiki/How-to-layout-a-graph)
- Cytoscape.js labels can be culled with `min-zoomed-font-size`. Text-background and outline (halo) properties exist, but their defaults were not retrieved. In Cytoscape Desktop, label background opacity runs 0–255. — [tessl mirror](https://tessl.io/registry/tessl/npm-cytoscape/files/docs/styling-system.md); [Cytoscape manual: Styles](https://manual.cytoscape.org/en/latest/Styles.html)
- Neo4j Bloom: captions can be shown on node, or per property set to "Show on hover" (tooltip). Caption text scales with node size. — [Neo4j Aura Explore styling](https://neo4j.com/docs/aura/explore/explore-visual-tour/styling/); [Neo4j community](https://community.neo4j.com/t/unable-to-see-tooltips-in-bloom/60436)

### Inferences
- Fovica can reuse the sigma pattern almost directly on Canvas 2D. Use a 100 px screen grid, rank candidates per cell (by query relevance, selection or recency rather than degree), allow `ceil(density/ratio²)` per cell, and require a rendered node size of at least 6 px. Selected, hovered and neighbour nodes always get labels.
- Fovica's assets are images, so many may need no on-canvas label at all. The thumbnail is the label, and text can go in the inspector or on hover, matching Bloom's "Show on hover".
- When labels do show over imagery, a text background or halo is the established way to keep them legible (Cytoscape's text-background and text-outline). On a dark "night atlas" theme a dark halo is the likely fit (inference).

### Gaps
- Gephi Label Adjust parameter names and defaults were not retrieved from primary docs.
- No primary research on label placement (for example point-feature label placement papers) was fetched.

## 4. Image-heavy graphs: keeping thumbnails legible and non-overlapping

### Takeaway
Image-similarity maps choose between two strategies. One is the raw embedding scatter (UMAP or t-SNE), where overlap is tolerated and zooming resolves it. The other is a grid layout that assigns each image a unique cell, as in PixPlot's rasterfairy view, guaranteeing zero overlap at some cost to fidelity. PixPlot offers both, with animated transitions between them. No verified source shows graph products jittering images.

### Cited Findings
- PixPlot reduces 2,048-dimension CNN features with UMAP to cluster visually similar images. It adds a "rasterfairy" grid view "that facilitates viewing similar images all at once", plus date-based layouts and animations between layout views. — [Yale DHLab PixPlot](https://dhlab.yale.edu/projects/pixplot); [libraries.io pixplot](https://libraries.io/pypi/pixplot)
- PixPlot's UMAP is "particularly sensitive" to hyperparameters including `--n_neighbors` (the local/global cluster trade-off) and `--min_dist`. — [libraries.io pixplot](https://libraries.io/pypi/pixplot)
- Yale DHLab also built a realtime t-SNE/UMAP image layout in JavaScript. — [realtime-image-layout README](https://www.github.com/YaleDHLab/realtime-image-layout/blob/master/README.md)
- Harvard Art Museums' "Surprise Machines" project visualised a whole image collection with a similar approach. — [arXiv 2308.09343](https://arxiv.org/pdf/2308.09343)
- Cytoscape.js image nodes use `background-image` (PNG/JPG/SVG/data URI, multiple layers), `background-fit` (`none`/`contain`/`cover`), `background-clip` (`node`/`none`), `background-image-smoothing` (default `yes`) and `background-image-containment` (`inside` default/`over`). Images extending past the node need `background-clip: none` plus `bounds-expansion`. — [Cytoscape.js docs](https://js.cytoscape.org/)
- Graphistry assigns icons per point with `encode_point_icon` (column value to icon name). — [Graphistry MCP encode_point_icon](https://glama.ai/mcp/servers/graphistry/graphistry-mcp/tools/encode_point_icon); [pygraphistry Plotter API](https://pygraphistry.readthedocs.io/en/latest/api/plotter.html)
- Bloom: categories can be given icons. — [Neo4j Bloom legend panel](https://Neo4J.com/docs/bloom-user-guide/current/bloom-visual-tour/legend-panel/)

### Inferences
- Square thumbnails need rectangle-aware overlap removal (PRISM, VPSC, Noverlap with margin, or collide with radius ≈ half-diagonal). Circle collision with radius = half side leaves corner overlaps; half-diagonal is safe but wastes space.
- A "snap to grid when zoomed in" mode, like PixPlot's grid toggle, is a strong option for Fovica's query results: show a lattice of thumbnails ordered by similarity, animated from map positions.
- To keep thumbnails legible, decode and display at the rendered pixel size (mipmapped or multi-resolution thumbnails). Miro's own advice to downscale heavy images points the same way.

### Gaps
- Not verified: Are.na, Eagle, Milanote, Muse, Pinterest, Google Arts & Culture t-SNE map ("X Degrees of Separation"/t-SNE map), Nomic Atlas image maps, and Kumu image nodes. Their overlap handling is unconfirmed.
- How rasterfairy computes the grid assignment was not retrieved.

## 5. Focus and highlight (hover, selection, local graph)

### Takeaway
There are three documented patterns. Obsidian highlights a node's connections on hover and offers a separate Local Graph with a depth slider. Kumu's focus mode hides everything outside N degrees, with keyboard stepping. sigma.js always labels hovered and highlighted nodes and their edges. Dimming the rest, as opposed to hiding it, is a common inference but was not documented in sources fetched here.

### Cited Findings
- Obsidian: "Hovering over a circle highlights that note's connections". "Open local graph" shows notes connected to the active note, and a depth slider sets how many link levels appear. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Kumu focus mode:
  - Activated by clicking and holding an element, or with the focus icon. Non-focused elements are "temporarily hidden".
  - `+`/`-` expand or contract by degree, a number key sets the degree, and `Esc` restores the map.
  - Advanced syntax: `focus: #jack out 2;`, multiple hubs, arbitrary selectors, `focus-direction` (`in`/`out`/`all`, default `all`).
  - `focus: prompt;` starts from a search box, with a default of one degree out.
  — [Kumu docs: Focus](https://docs.kumu.io/guides/focus)
- sigma.js: hovered and highlighted nodes force their incident edge labels to show. — [sigma.js labels.ts](https://raw.githubusercontent.com/jacomyal/sigma.js/main/packages/sigma/src/core/labels.ts)
- Bloom: properties can be set to "Show on hover" as tooltips. — [Neo4j community](https://community.neo4j.com/t/unable-to-see-tooltips-in-bloom/60436)

### Inferences
- For Fovica, the Kumu "out N" stepping maps neatly onto a depth control in the inspector. On a dense map, dimming non-neighbours (keeping spatial context) is likely better than hiding them, because hiding re-flows attention. Hiding suits a "local map" mode.
- A query result could get the same treatment as a focus set: matches at full opacity with forced labels, the rest dimmed to about 15–25% (an inference, not from sources).

### Gaps
- Gephi and Cytoscape.js hover and selection specifics were not fetched; Cytoscape relies on user-defined `:selected` and class styles.
- Bloom's "dim others" behaviour was not confirmed.

## 6. Overlap removal and spacing in practice

### Takeaway
There are two families. Force-integrated methods add collision to the simulation: ForceAtlas2 "Prevent Overlapping" and d3 `forceCollide`. Post-processing methods run after layout: Gephi Noverlap, PRISM and VPSC. Both sources warn that running overlap prevention during the main layout slows convergence, so the advice is to apply it after the layout settles.

### Cited Findings
- ForceAtlas2 "Prevent Overlapping":
  - "the repulsion is modified so that the nodes do not overlap". Gephi uses a size parameter of 100.
  - It "adds a considerable friction in the convergence movement", and "it is necessary to apply it only after the convergence of graph spatialization".
  - Other options: LinLog mode (logarithmic attraction gives tighter, more readable clusters but needs rescaling), gravity and strong gravity, Dissuade Hubs, and a single Scaling parameter.
  — [Jacomy et al. 2014](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0098679)
- Gephi Noverlap parameters: speed (versus precision), ratio (multiplies the effective radius, giving more spacing around big nodes) and margin (constant space added to the radius). It "doesn't manage labels". — [Gephi Noverlap plugin](https://gephi.org/desktop/plugins/noverlap)
- graphology-layout-noverlap is the JS port, used with sigma. — [Graphology Noverlap](https://graphology.github.io/standard-library/layout-noverlap)
- d3 `forceCollide`:
  - Treats nodes as circles and requires distance ≥ r(a)+r(b).
  - Defaults: radius 1, strength 1 (range 0–1), iterations 1.
  - Uses anticipated positions (x+vx, y+vy) and adjusts velocity, a soft constraint that "reduces jitter". More iterations make it more rigid but cost more per tick.
  - The radius accessor is evaluated at init, not per tick.
  — [d3-force collide](https://d3js.org/d3-force/collide)
- PRISM (Gansner and Hu, JGAA 14(1) 2010; GD 2008 conference version):
  - Builds a Delaunay proximity graph and minimises stress on it. Remaining overlaps are added as edges and the solve repeats until a scan-line check finds none.
  - It preserves layout shape with little extra area.
  - A noted weakness is that the proximity graph does not capture all overlaps and preserves only local distances.
  — [JGAA paper](https://jgaa.info/index.php/jgaa/article/view/paper198); [FORBID, arXiv 2208.10334](https://arxiv.org/pdf/2208.10334)
- FORBID (2022) is a later stochastic-gradient-descent overlap remover that positions itself against PRISM. — [arXiv 2208.10334](https://arxiv.org/pdf/2208.10334)
- Gansner and Hu extended the proximity-stress approach to node and edge labels. — [arXiv 0911.0626](https://arxiv.org/pdf/0911.0626)

### Inferences
- For Fovica (about 120 assets now, Canvas 2D), the cheapest robust option is to run the force layout and then, after it settles, enable collide with radius = half-diagonal of the thumbnail at the current zoom's thumbnail scale, plus a margin. Alternatively, run a PRISM or Noverlap pass once.
- Overlap at thumbnail scale depends on zoom, because world-space spacing is fixed while thumbnail screen size grows as sqrt(zoom). Either (a) size thumbnails in world space so that "no overlap at max thumbnail size" holds, or (b) accept overlap and resolve it on demand with a grid snap (PixPlot-style).

### Gaps
- VPSC (Dwyer, Marriott and Stuckey) was not fetched. Its role, as orthogonal-ordering-preserving rectangle overlap removal used in WebCoLa, is from background knowledge only.

## 7. What users praise and complain about

### Takeaway
"Hairball" complaints about Obsidian's global graph are consistent. Past about 5k notes the view becomes unreadable, and past about 25k it becomes impractical to render. The community fixes are filtering, hub notes (MOCs), local graphs, and plugins that collapse folders or cluster.

### Cited Findings
- An Obsidian forum thread (Sept 2025, closed Nov 2025 without a fix) covers graph view failing on large vaults. One user had to delete about 100k of 130k notes to render about 29k. Another wrote "I don't think anything above 25K files is practical". — [Obsidian forum](https://forum.obsidian.md/t/obsidian-graph-view-doesnt-work-for-a-large-vault/106287)
- A search filter on a large vault can freeze Obsidian. — [Obsidian forum](https://forum.obsidian.md/t/graph-view-displaying-filtered-out-path-in-large-vault-and-freezing/102331)
- Commentary describes the default graph as a "hairball graph where nothing is findable", and recommends concept hubs. — [dev.to](https://dev.to/whoffagents/my-obsidian-vault-was-a-pile-of-disconnected-islands-ten-concept-hubs-turned-it-into-a-brain-3db5)
- Plugins built around the problem:
  - Advanced Graph View targets 5,000–50,000-note vaults where the default "collapses into a hairball".
  - Fast Graph View collapses large folders into metadata nodes.
  - Graph Spawn notes it "does not untangle a single connected hairball".
  — [Advanced Graph View](https://github.com/n23eos/advanced_graph_view); [Fast Graph View](https://community.obsidian.md/plugins/fast-graph-view); [Graph Spawn](https://community.obsidian.md/plugins/graph-spawn)
- Neo4j users have asked for adjustable caption text size in Bloom. — [Neo4j discourse](https://discourse.neo4j.com/t/allow-resizing-of-node-caption-text-in-neo4j-bloom/22669)
- Miro users report zoom-out slowness on large boards. — [Miro community](https://community.miro.com/ask-the-community-45/which-type-of-objects-affect-performance-the-most-5094)
- Research: Ghoniem, Fekete and Castagliola (InfoVis 2004) found matrices beat node-link diagrams on most tasks for graphs above about 20 vertices, except path finding, where node-link wins. A 2019 Network Science experiment on 20–50-node social networks found node-link more accurate and faster. — [dblp](https://dblp.org/rec/conf/infovis/GhoniemFC04); [Network Science 2019](https://resolve.cambridge.org/core/journals/network-science/article/understanding-nodelink-and-matrix-visualizations-of-networks-a-largescale-online-experiment/C293136C4761F09D4C2C328E2BC19287)

### Inferences
- The recurring fix is not better rendering of the whole graph but a smaller visible graph: filter, focus, local depth, or cluster collapse. For Fovica, the inspector's query result should drive a visible subset, with the rest dimmed or hidden, rather than relying on global legibility.
- Fovica's map is about 120 nodes now, well below hairball scale. Congestion there is more likely caused by thumbnail size relative to spacing and by edge density than by node count.

### Gaps
- No Reddit or Hacker News threads were fetched directly.
- No user feedback on image-node graph tools (Eagle, Are.na, Heptabase) was gathered.
