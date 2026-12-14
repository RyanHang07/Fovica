# Edge Clarity in Network-Graph, Knowledge-Graph and Mind-Map Programs

Scope note: about 21 tool calls, checked on 2026-11-17. Findings cite pages fetched or search results in this session. Anything marked "background knowledge (unverified this session)" comes from the researcher's prior knowledge, not from a source fetched here. The report writer should treat it as a lead to check, not as a citable fact.

## 1. Product behaviours: how real tools render and route edges

### Takeaway
Shipping products mostly use straight or simple single-curve edges, plus a few aids: direction toggles, thickness and curvature knobs, hover highlighting, and parallel-edge grouping. Full bundling or obstacle-avoiding routing appears only in diagram-grade tools (yEd/yFiles, libavoid/ELK, Graphviz) and as optional add-ons. Cytoscape.js has the richest per-edge geometry vocabulary. Even so, it defaults to the cheapest style, `haystack`.

### Cited Findings

**Cytoscape.js (curve-style vocabulary)**
- `curve-style` values: `haystack` is the **default**. The docs call it "very fast, bundled straight edges for which loops and compounds are unsupported", and endpoint arrows are not supported. The other values are `straight` (all arrows supported), `straight-triangle`, `bezier` ("bundled curved edges", each a quadratic Bézier, with the centre edge of an odd-numbered bundle drawn straight), `unbundled-bezier` (manual control points relative to source and target), `segments` (series of straight lines), `round-segments` (rounded corners), `taxi` ("right-angled lines, hierarchically bundled") and `round-taxi`. — [Cytoscape.js docs, Edge line section](https://js.cytoscape.org/)
- Control-point properties. `control-point-step-size` is the perpendicular distance between successive bezier edges in a bundle. `control-point-distance` overrides the step size, and the docs warn that edges sharing a value will overlap. `control-point-weight` places the control point along source→target, usually 0–1. — [Cytoscape.js docs](https://js.cytoscape.org/)
- `edge-distances` defaults to `intersection`, which measures from node shape outlines. With `intersection`, endpoints stop at the node border instead of the centre, a built-in endpoint trim. `node-position` uses node centres. `endpoints` uses `source-endpoint` and `target-endpoint`, which take a position or an angle. — [Cytoscape.js docs](https://js.cytoscape.org/)
- Edge casings and gradients:
  - `line-outline-width` and `line-outline-color` draw a casing around the edge.
  - `line-fill` is `solid` by default, or `linear-gradient` (source→target) or `radial-gradient`. Stops are set with `line-gradient-stop-colors` and `line-gradient-stop-positions`.
  - `line-cap` defaults to `butt`.
  - `line-opacity` applies to the line, outline and arrow.
  
  — [Cytoscape.js docs](https://js.cytoscape.org/)
- Viewport options `hideEdgesOnViewport` (default `false`), `textureOnViewport` (default `false`) and `motionBlur` (default `false`) are now described as "largely moot" because of renderer performance improvements. — [Cytoscape.js docs, core init options](https://js.cytoscape.org/)
- Gap: `haystack-radius`, `taxi-direction`, `taxi-turn`, `source-distance-from-node` and arrow-shape defaults fall in a part of the page that was not read (see Gaps).

**sigma.js (v3/v4, WebGL)**

All settings below come from the [sigma.js settings reference](https://www.sigmajs.org/reference/settings/).
- `hideEdgesOnMove` defaults to `false`. It hides edges while the camera moves.
- `minEdgeThickness` defaults to `1.7` px.
- `antialiasEdges` defaults to `true`. The docs note that disabling it is "much faster on large graphs".
- `enableEdgeEvents` defaults to `false` and has a performance cost.
- `edgePickingPadding` defaults to `4` px of extra hit area around an edge.
- `itemSizesReference` defaults to `"positions"`, with `"screen"` as the alternative.
- `zoomToSizeRatioFunction` defaults to `Math.sqrt`. It controls how edge and node sizes scale with zoom.
- `renderEdgeLabels` defaults to `false`. With `labelVisibility: "auto"`, an edge label shows when one of its endpoints is hovered or highlighted.

Curved edges ship as a separate package, `@sigma/edge-curve`. It renders quadratic Bézier edges and exports `EdgeCurvedArrowProgram` and `DEFAULT_EDGE_CURVATURE`; the numeric value was not retrieved. — [@sigma/edge-curve README](https://cdn.jsdelivr.net/npm/@sigma/edge-curve@3.1.0/README.md); [npm](https://www.npmjs.com/package/@sigma/edge-curve)

**Obsidian Graph view**

All settings below come from the [Obsidian Help, Graph view](https://obsidian.md/help/plugins/graph).
- Edge-related Display settings: "Arrows" (shows link direction) and "Link thickness".
- Forces: "Link force", "Link distance", "Repel force" and "Center force".
- Hovering a node highlights its connections. This is an interaction, not a named setting.
- Filters: "Existing files only", "Orphans", "Tags", "Attachments" and search. "Groups" colour nodes by query.
- Obsidian has no documented edge bundling, curvature or routing. Edges are straight.

**Kumu**
- Connection `curvature` is set in `connection { }` styling, with a default of `0.25`. It "accepts any positive or negative real number". — [Kumu docs](https://docs.kumu.io/guides/controls.md)
- Direction is per connection. Directed means one arrow, mutual means arrows at both ends, and undirected means no arrows. Arrow size comes from `arrow-width` and `arrow-height` (example values 5/3) and `arrow-min-width` and `arrow-min-height`, and it scales with connection width. — [Kumu docs](https://docs.kumu.io/guides/controls.md)
- Kumu also has Focus, Cluster and Showcase guides (focus mode hides elements beyond N steps from a selection). Their exact edge behaviour was not fetched. — [Kumu docs index pointer](https://docs.kumu.io/guides/focus.md)

**Linkurious Ogma (parallel-edge handling)**
- Edge grouping is a toggleable transformation, `ogma.transformations.addEdgeGrouping()`. It is not a setting. — [Ogma EdgeGroupingOptions](https://doc.linkurious.com/ogma/latest/api/types/edgegroupingoptions.html)
  - `groupIdFunction` decides which parallel edges merge. Returning `undefined` leaves an edge ungrouped.
  - `generator` builds the meta-edge.
  - `separateEdgesByDirection` defaults to false, so opposite-direction edges are grouped together.
  - The meta-edge keeps `subEdges` so the originals can be recovered.
  - `transformation.toggle(duration)` animates the change.
- The official example groups by a data property and **sums widths** into the meta-edge, which makes edge width encode multiplicity. Option sets differ between 4.6, 5.x and 6.0 (for example, 6.0 drops `duration`). — [Ogma group-edges example 5.3](https://doc.linkurious.com/ogma/5.3/examples/group-edges.html)

**yEd (yWorks)**
- "Generic Edge Bundling" is a router applied after any existing layout, on undirected graphs.
  - Scope options: All Edges, Selected Edges, or Edges at Selected Nodes.
  - "Bundling Strength": low values show node-to-node connectivity, high values show higher-level connectivity.
  - "Bundling Quality": lower values are faster but may produce more crossings and unbundled edges.
  - "Maximal Duration" sets a time limit.
  - The router ignores existing bends and scores edge-pair compatibility by proximity and similar length.
  - Explicitly, it **does not prevent node–edge overlaps**.
  
  — [yEd manual, Generic Edge Bundling](https://yed.yworks.com/support/manual/layout/router_edge_bundling.html)
- yFiles for HTML, yEd's commercial SDK sibling, documents the same edge bundling feature, and a demo is available. — [yFiles dev guide](https://docs.yworks.com/yfiles-html/dguide/layout-edge_bundling/); [demo](https://www2.yworks.com/demos/layout/edgebundling)

**Graphviz**

All settings below come from [Graphviz `splines` attribute](https://graphviz.org/docs/attrs/splines/).
- `splines` values:
  - `none` or `""`: no edges drawn.
  - `line` or `false`: straight segments.
  - `polyline`
  - `ortho`: axis-aligned segments.
  - `curved`: arcs.
  - `spline` or `true`: splines **routed around nodes**.
- When `splines` is unset, the default depends on the engine. `dot` draws splines and all other engines draw line segments.
- In neato and similar engines, `splines=true` requires non-overlapping nodes, so it must be paired with an `overlap` setting.
- In `fdp`, `splines="compound"` makes edges avoid clusters as well as nodes.
- `ortho` does not handle ports or (in dot) edge labels.

**Gephi**
- Force-Directed Edge Bundling for Gephi was built in a GSoC project (Taras Klaskovsky), together with an "edge layout API". That project post says it would be "available in the next release". — [Gephi GSoC blog](https://2.ravana69.workers.dev/https/gephi.wordpress.com/tag/layout)
- A 2016-era Stack Overflow question asks how to do FDEB in Gephi, which suggests it was not easily available in the standard release. — [SO archive](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/41070574/how-to-do-force-directed-edge-bundling-in-gephi)
- Status in Gephi 0.10.x is unverified.

**Other libraries that ship bundling**
- AntV G6 has a built-in edge-bundling plugin (FDEB-style). Its compatibility threshold defaults to 0.6 and its simulation cycles default to 6. — [G6 edge bundling](https://g6.antv.antgroup.com/en/manual/plugin/build-in/edge-bundling)
- d3.ForceBundle is a standalone FDEB implementation. — [vasturiano/d3.ForceBundle](https://github.com/vasturiano/d3.ForceBundle)

### Inferences
- Across the products found, the shared "clarity kit" is: endpoints stop at the node border (Cytoscape `edge-distances: intersection`), a minimum pixel width (sigma `minEdgeThickness` 1.7), a zoom-dependent size curve (sigma `Math.sqrt`), hover-to-reveal neighbourhood (Obsidian, sigma auto labels), and parallel-edge merging with summed width (Ogma). Fovica already does endpoint trimming, halos and per-pair bundling, so it is already beyond what Obsidian and sigma ship by default.
- Cytoscape's `bezier` style bundles only *parallel* edges between the same pair (fanned by `control-point-step-size`). It is not geometric bundling. Fovica's per-cluster-pair bundling is closer to Ogma's meta-edge idea, applied at the cluster level.
- The yEd note that the bundler "does not prevent node–edge overlaps" matters directly. Geometric bundling and node avoidance are separate passes, and products do not combine them by default.

### Gaps
- Neo4j Bloom, Graphistry, Cosmograph, TheBrain, XMind and MindNode edge settings were **not retrieved**. The Cosmograph configuration page fetched returned no link options.
  - Background knowledge (unverified this session): Cosmograph and cosmos.gl expose `curvedLinks`, `linkWidth`, `linkArrows`, `linkGreyoutOpacity` and `linkVisibilityDistanceRange` / `linkVisibilityMinTransparency`, which fade long links by on-screen length.
  - Background knowledge (unverified): Neo4j Bloom draws parallel relationships as fanned curves.
  - Background knowledge (unverified): XMind and MindNode draw tapered tree "branches" from parent to child, plus a separate dashed, curved "Relationship" line with user-draggable control points for cross-links.
  - Verify all three before citing.
- Cytoscape `haystack-radius`, `taxi-*`, `source-distance-from-node` and arrow shapes are on the unread part of a 400k-character page. Read js.cytoscape.org from offset 300000.
- ELK's general edge routing options (`elk.edgeRouting`: ORTHOGONAL, POLYLINE, SPLINES) were not fetched. Only the ELK libavoid wrapper was seen (see Q4).

## 2. Edge filtering, thresholding and LOD

### Takeaway
The documented mechanisms are simple:
- Hide edges during camera motion (sigma `hideEdgesOnMove`, Cytoscape `hideEdgesOnViewport`, now "largely moot" in Cytoscape).
- Scale width with zoom (sigma `zoomToSizeRatioFunction`).
- Reveal labels and edges on hover or focus (Obsidian, sigma).
- Filter out orphans and unresolved nodes (Obsidian).

Users report that a "local" or neighbourhood graph is what makes edges usable at scale.

### Cited Findings
- sigma.js settings ([settings reference](https://www.sigmajs.org/reference/settings/)):
  - `hideEdgesOnMove` defaults to `false`.
  - `zoomToSizeRatioFunction` defaults to `Math.sqrt`, so on-screen edge width grows sub-linearly with zoom.
  - `itemSizesReference: "screen"` makes sizes pixel-based at the default zoom.
  - Edge labels appear on hover or highlight under `labelVisibility: "auto"`.
- Cytoscape's `hideEdgesOnViewport` and `textureOnViewport` both default to `false` and are "largely moot" now. — [Cytoscape.js](https://js.cytoscape.org/)
- Obsidian has no weight threshold. Filtering is by node class ("Existing files only", "Orphans", tags, attachments, search), and hover highlights connections. — [Obsidian Help](https://obsidian.md/help/plugins/graph)
- User consensus from forum and blog sources (mixed authority): "local graph is actually useful. Full graph is mostly a poster". Search filters are the recommended way to make the full graph usable. — [Obsidian forum: what's the point of graph view](https://forum.obsidian.md/t/whats-the-point-of-the-graph-view-how-are-you-using-it/71316); [Obsidian forum: "You all say the graph is useless"](https://forum.obsidian.md/t/you-all-say-the-graph-is-useless-let-me-show-you-how-to-use-it/116738); [codeculture blog](https://codeculture.store/blogs/developer-culture/obsidian-graph-view-useful)
- yEd lets bundling apply only to "Edges at Selected Nodes", which is a selection-scoped routing pass. — [yEd manual](https://yed.yworks.com/support/manual/layout/router_edge_bundling.html)

### Inferences
- For Fovica (about 2 edges per node, about 10 clusters), a common pattern is a quiet default (backbone only) with full neighbourhood shown on hover or selection. Obsidian users endorse this as the only readable mode at scale. Fovica's "spanning-tree backbone" is a structural version of a weight threshold.
- Background knowledge (unverified): Cosmograph's `linkVisibilityDistanceRange` fades links by on-screen length, a length-based LOD rather than a weight-based one. It is worth verifying because it suits a zoomable map. Long inter-cluster links fade at overview, and short intra-cluster links persist.

### Gaps
- No primary docs were found for Gephi's edge weight filter (Filters › Edges › Edge Weight range) or for opacity-by-weight defaults in any product.

## 3. Edge bundling: techniques, products, ambiguity

### Takeaway
Bundling reduces clutter but creates **false adjacency**: two independent edges merged into one bundle look connected. Edge-Path Bundling (Wallinger et al., TVCG 2022) bundles each edge only along an existing shortest path in the graph, which avoids "independent edge ambiguity". Shipping bundlers are post-layout routers (yEd/yFiles, G6, d3.ForceBundle, a Gephi GSoC plugin). None of the consumer knowledge-graph tools ship bundling.

### Cited Findings
- Edge-Path Bundling: Wallinger, Archambault, Auber, Nöllenburg and Peltonen, IEEE TVCG vol. 28 no. 1, pp. 313–323, DOI 10.1109/TVCG.2021.3114795 (VIS 2021).
  - Each edge is bundled along a weighted shortest path, which limits its deviation from a straight line.
  - It "does not incur independent edge ambiguities typically seen in all edge bundling methods". Independent edge ambiguity is defined as independent edges clustered together, "leading to the perception of false adjacencies".
  - Bundling strength is tuned by shortest-path and Euclidean distances. Directed bundling emerges naturally.
  - The evaluation is metric-based, not a user study.
  
  — [IEEE VIS 2021 page](https://content.ieeevis.org/year/2021/paper_v-full-1368.html); [arXiv 2108.05467](https://www.alphaxiv.org/abs/2108.05467v1)
- yEd's bundler pairs edges by proximity and length similarity. It does not avoid node–edge overlaps, and lower quality may leave crossings or unbundled straight edges. — [yEd manual](https://yed.yworks.com/support/manual/layout/router_edge_bundling.html)
- G6's FDEB plugin defaults to a compatibility threshold of 0.6 and 6 cycles. — [G6](https://g6.antv.antgroup.com/en/manual/plugin/build-in/edge-bundling)
- KDEEB (kernel density estimation edge bundling, Hurter, Ersoy and Telea, 2012) has a project page, and image-based bundling papers (SBEB, InfoVis 2011) come from the same group. — [KDEEB page](https://webspace.science.uu.nl/~telea001/InfoVis/KDEEB); [SBEB PDF](https://webspace.science.uu.nl/~telea001/uploads/PAPERS/InfoVis11/sbeb.pdf)
- A student survey of edge-bundling techniques lists FDEB, HEB, KDEEB and others. It is a secondary source. — [TU Graz IVIS survey](https://courses.isds.tugraz.at/ivis/surveys/ss2017/ivis-ss2017-g4-survey-edge-bundling.pdf)

### Inferences
- Fovica bundles *per cluster pair*, so the bundle itself means "these two clusters relate". That is a legitimate aggregate claim. Inside a bundle, though, individual endpoints become ambiguous, the classic bundling cost. Mitigations from the literature and products:
  1. Ogma-style meta-edge, one stroke whose width equals the count, which expands on hover or selection.
  2. Edge-path-style constraint: only let an edge share a route where the graph has a real path.
  3. Unbundle on selection, so a selected node's edges are drawn individually and highlighted.
- Background knowledge (unverified): Holten 2006 HEB bundles along a hierarchy (cluster tree) with a β tension parameter. Fovica's named clusters are a natural hierarchy, so HEB through cluster centroids fits closely. Holten and van Wijk 2009 FDEB uses compatibility measures (angle, scale, position, visibility) and iterative subdivision.

### Gaps
- The original Holten 2006, Holten and van Wijk 2009 FDEB and KDEEB papers were not fetched. Their parameter defaults (β=0.85 in HEB; FDEB K, cycles, subdivision) are unverified.
- Confluent drawing was not researched.
- No user-study evidence was found this session on how bundling affects path-tracing accuracy.

## 4. Routing edges around nodes

### Takeaway
Obstacle-avoiding routing is mature in diagramming libraries:
- libavoid: orthogonal and polyline, with nudging to separate shared segments.
- ELK: a libavoid wrapper.
- Graphviz: `splines=true` with non-overlapping nodes.

These tools route around rectangles or shapes after layout. Force-layout node graphs (Obsidian, sigma, Cytoscape defaults) do not route at all.

### Cited Findings
- libavoid (Adaptagrams, Michael Wybrow, LGPL 2.1+) is a C++ library for "fast, object-avoiding orthogonal and polyline connector routing for use in interactive diagram editors".
  - Polyline connectors follow shortest paths around obstacles. Orthogonal connectors are shortest-path orthogonal polylines.
  - Nudging separates overlapping segments, and the `performUnifyingNudgingPreprocessingStep` option improves ordering.
  - There are no official releases, but the code is described as stable.
  
  — [libavoid docs](https://www.adaptagrams.org/documentation/libavoid.html); [Avoid namespace](https://www.adaptagrams.org/documentation/namespaceAvoid.html)
- ELK exposes libavoid as an algorithm (`org.eclipse.elk.alg.libavoid`). `nudgeOrthogonalSegmentsConnectedToShapes` defaults to false, and the ideal nudging distance defaults to 4. JointJS's `@joint/router-avoid` (libavoid-js) sets `idealNudgingDistance` to 5. — [ELK libavoid algorithm](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-alg-libavoid.html); [ELK option](https://eclipse.dev/elk/reference/options/org-eclipse-elk-alg-libavoid-nudgeOrthogonalSegmentsConnectedToShapes.html); [JointJS standalone link routing](https://docs.jointjs.com/learn/features/automatic-layouts/standalone-link-routing)
- libavoid-js is a JS/WASM port published on npm. — [libavoid-js typings](https://cdn.jsdelivr.net/npm/libavoid-js@0.5.0-beta.5/dist/index.d.ts)
- Graphviz `splines=true` routes splines around nodes but requires non-overlapping nodes (`overlap`). `splines=compound` (fdp) also avoids clusters. — [Graphviz splines](https://graphviz.org/docs/attrs/splines/)
- Algorithm papers: Wybrow, Marriott and Stuckey on incremental connector routing (GD 2005) and orthogonal connector routing (GD 2009). — [DOI 10.1007/11618058_40](https://www.doi.org/10.1007/11618058_40)

### Inferences
- Fovica's "pick a bend from 7 candidates" is a cheap discrete version of polyline or spline routing. libavoid-js offers true shortest-path polylines around obstacles (nodes as circles approximated by polygons), which could then be smoothed. At about 120–1000 nodes this is likely feasible, but routing is incremental and stateful, so live relayout cost is a consideration. Not measured.
- `splines=compound` (avoid clusters too) maps onto a Fovica option: route inter-cluster edges around, not through, other clusters' hulls.

### Gaps
- No source was retrieved on edge-repulsion forces in force-directed layouts (for example, node–edge repulsion as in "ImPrEd" or edge–node forces in fdp). ELK's `elk.edgeRouting` SPLINES mode was not fetched.
- Graphviz `sep`/`esep` semantics (esep is the margin used for spline routing around nodes) were not in the fetched page. That definition is background knowledge, unverified.

## 5. Crossing reduction and which edge aesthetics matter most

### Takeaway
- **Crossings matter, but crossing angle matters a lot.** Crossings at large angles are "much less harmful" than shallow ones (Huang, Eades and Hong).
- Curved edges are not a free win. Xu et al. 2012 found significant performance differences between straight and curved edges and between curvature levels. Secondary sources say straight edges were faster and more accurate, but this could not be confirmed from the abstract.

### Cited Findings
- Huang, Eades and Hong (2014), "Larger crossing angles make graphs easier to read", J. Visual Languages & Computing 25(4):452–465. Secondary citations summarise it as saying crossings with large angles are much less harmful than shallow crossings. In a related study, users were quickest with drawings with **curved crossing edges** rather than mixed drawings with no crossings. The authors suggested curves may be better used to increase crossing angle than to remove crossings entirely. — [arXiv 2410.12083 (secondary)](https://arxiv.org/pdf/2410.12083); [UTS repository: crossing number vs crossing angle](https://opus.lib.uts.edu.au/handle/10453/16557)
- Xu, Rooney, Passmore, Ham and Nguyen (2012), "A User Study on Curved Edges in Graph Visualization", IEEE TVCG (InfoVis 2012).
  - Two experiments compared straight edges, several curvature levels, and mixed straight and curved edges.
  - Tasks were connectivity, shortest path, node degree and common neighbours.
  - The abstract reports "significant performance differences between the straight and curved edges and clear distinctions between variations of curved edges".
  - The direction is not stated in the abstract. Secondary sources claim straight edges gave shorter times and fewer errors, and that participants preferred straight edges. This is **unconfirmed from the primary source**.
  
  — [IEEE VIS 2012 page](https://ieeevis.org/year/2012/paper/infovis/user-study-curved-edges-graph-visualization); [Springer chapter](https://www.springerprofessional.de/a-user-study-on-curved-edges-in-graph-visualisation/3911716)
- "Effects of curves on graph perception" (PolyU) is a related study, not fetched. — [PolyU](https://research.polyu.edu.hk/en/publications/effects-of-curves-on-graph-perception/)

### Inferences
- For Fovica's bend selection: a bend should be judged mainly by (a) avoiding passes through nodes and (b) raising the angle at unavoidable crossings, more than by eliminating every crossing. Low curvature is safer than high curvature. Mild curvature is also what Kumu (0.25) and sigma's curved program default to.
- Background knowledge (unverified): Purchase 1997/2002 found crossings to be the most important aesthetic for path tasks, with bends and symmetry having smaller effects. This needs a primary citation before use.

### Gaps
- Purchase 1997/2002 primary papers were not fetched.
- No research was retrieved on crossing reduction specific to clustered undirected force layouts (for example, cluster ordering on a circle, or minimising inter-cluster crossings by cluster placement).

## 6. Edge styling for traceability

### Takeaway
- The strongest evidence is for **tapered edges** to show direction. Holten and van Wijk (CHI 2009) found tapered edges beat arrows, especially at high-degree vertices, and a 2011 extended study confirmed tapered edges outperform other static representations.
- Products also offer casings (`line-outline-*`), gradients source→target (`line-fill: linear-gradient`), endpoint gaps (`edge-distances: intersection`), and neighbourhood highlighting on hover.

### Cited Findings
- Holten and van Wijk, "A user study on visualizing directed edges in graphs", CHI 2009. It tested standard arrow, tapered, curved (clockwise-biased), green→red colour, dark→light intensity and others. For high-degree vertices, tapered edges performed better than arrows and others. — [CHI 2009 bib](https://bibtex.github.io/CHI-2009-HoltenW.html); [Holten 2010 report PDF](https://www.lri.fr/~isenberg/publications/papers/Holten_2010_PEO.pdf)
- Holten, Isenberg, van Wijk and Fekete, PacificVis 2011, "An extended evaluation of the readability of tapered, animated, and textured directed-edge representations". Tapered edges again outperformed the other static representations. Tapered-intensity and dark-to-light were among the variants. — [Holten 2011 PDF](https://www.lri.fr/~isenberg/publications/papers/Holten_2011_AEP.pdf); [AMiner](https://www.aminer.org/pub/53e9a5e9b7602d9702f12096/an-extended-evaluation-of-the-readability-of-tapered-animated-and-textured-directed)
- Cytoscape provides `line-outline-width` and `line-outline-color` (casing), `line-fill: linear-gradient` with stop colours (source→target colour), `edge-distances: intersection` (stop at the node border) and `line-cap`. — [Cytoscape.js](https://js.cytoscape.org/)
- Kumu arrow size scales with connection width, and curvature defaults to 0.25. — [Kumu docs](https://docs.kumu.io/guides/controls.md)
- In Obsidian, hover highlights a node's connections. The "Arrows" toggle exists, but arrows are off unless enabled (the off default is background knowledge, unverified). — [Obsidian Help](https://obsidian.md/help/plugins/graph)
- sigma's `edgePickingPadding` of 4 px widens the hover hit area, so thin edges remain targetable. — [sigma settings](https://www.sigmajs.org/reference/settings/)

### Inferences
- Fovica's edges are undirected (likeness or shared trait), so taper-for-direction is not needed. Two techniques transfer to tracing:
  - A **casing or halo under the edge** in the background colour. At a crossing, the top edge visibly "cuts" the lower one, so each line reads as continuous.
  - A **gradient keyed to each endpoint's cluster colour**, so a long inter-cluster edge says where it is going. Fovica's single-cyan-signal design direction limits this. Gradient opacity (dense at the ends, faint mid-span), or a cyan highlight only for the selected path, may fit better. This is an inference.
- A generous hover hit area (sigma's 4 px padding) plus highlighting the entire 1-hop neighbourhood (edges and endpoint nodes) at full contrast, while dimming everything else, is the most common product pattern for "following a link".

### Gaps
- No user studies were found on edge casings or halos, or on gradient-by-endpoint for undirected graphs.

## 7. User praise and complaints

### Takeaway
The dominant complaint is that the full graph becomes a "hairball" or "poster" as it grows. The dominant fixes users praise are the local or neighbourhood graph, search filters, and structured alternatives (ExcaliBrain, hierarchical plugins).

### Cited Findings
- An Obsidian forum user says the full graph became "completely useless" as notes grew. Another user said it "didn't work the way I had imagined". — [Obsidian forum thread](https://forum.obsidian.md/t/whats-the-point-of-the-graph-view-how-are-you-using-it/71316)
- A developer blog calls the full graph N² and a "hairball graph where nothing is findable". It is a low-authority source. — [codeculture.store](https://codeculture.store/blogs/developer-culture/obsidian-graph-view-useful)
- A Reddit user (via mirror) says that with thousands of nodes the view is "pretty useless", while another defends it when used with search terms. — [r/ObsidianMD mirror](https://reddit.birdcat.cafe/r/ObsidianMD/comments/1kbgrs1/is_graph_view_really_useful)
- A forum post argues the graph is useful with search filters that exclude paths or tags. — [Obsidian forum](https://forum.obsidian.md/t/you-all-say-the-graph-is-useless-let-me-show-you-how-to-use-it/116738)
- Large-vault performance complaint: [Obsidian forum: graph view doesn't work for a large vault](https://forum.obsidian.md/t/obsidian-graph-view-doesnt-work-for-a-large-vault/106287.md)
- Users point to ExcaliBrain (hierarchical structure) as a structured alternative. — [Obsidian forum](https://forum.obsidian.md/t/whats-the-point-of-the-graph-view-how-are-you-using-it/71316)

### Inferences
- Complaints are about **global density**, not edge geometry. Users do not ask for better curves. They ask for less shown and for structure. This supports Fovica's backbone-plus-on-demand approach over investing more in routing finesse.

### Gaps
- No complaints were collected for Gephi, Kumu, yEd, Bloom or TheBrain. No GitHub issues were collected on Cytoscape or sigma edge-overlap problems.
