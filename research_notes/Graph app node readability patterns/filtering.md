# Filtering and scoping in graph, knowledge-graph and mind-map apps

Research date: 2026-11-17. Products below are current as of 2025–2026 unless flagged. "Documented" means stated in vendor docs or release notes. "Inference" means my reading, not the vendor's claim.

## Local and neighbourhood views: how is depth decided, and how does expansion animate?

### Takeaway
Every product scopes by a focus plus a hop count. Obsidian and Kumu give the user a depth control (a slider, or +/- and number keys), TheBrain fixes the scope at one hop, and Bloom and Linkurious grow the view one click at a time, with a safeguard cap on neighbours. The only documented design that ranks *which* neighbours to add, rather than adding all of them, is the research DOI model (top-N by interest).

### Cited Findings
- **Obsidian local graph.** Opened with the "Open local graph" command and uses the same settings as the global graph. Depth is "a slider at the top of the local Graph Filter Settings panel". Each level adds notes connected to the previous level's notes. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- The official help page does not document the local graph's incoming, outgoing or neighbour-link toggles, and gives no defaults. A third-party article says turning off neighbour links hides the lines between surrounding notes, leaving only edges to the current note (unverified against official docs). — [Obsidian Help](https://obsidian.md/help/plugins/graph); [XDA](https://www.xda-developers.com/ignored-obsidian-graph-view-for-years-but-i-was-looking-at-the-wrong-graph/)
- Obsidian local-graph filter settings do not persist per note. A long-running feature request asks for this, and the "Sync Graph Settings" community plugin is a workaround. — [Obsidian Forum: Persistent settings from local graph](https://forum.obsidian.md/t/persistent-settings-from-local-graph-save-local-graph-settings/11195?page=3)
- A separate request asks for a depth slider on the *filtered* global graph, which shows that depth only exists in the local view. — [Obsidian Forum: Add a depth slider to filtered graph view](https://forum.obsidian.md/t/add-a-depth-slider-to-filtered-graph-view/11571)
- **Kumu focus.** To activate it, click and hold an element, connection or loop, or select one and click the focus icon. `+` and `-` expand and contract by one degree, and a number key sets an exact degree. `esc` or the focus icon restores the full map. Non-focused items are temporarily hidden, not deleted. — [Kumu docs: Focus](https://docs.kumu.io/guides/focus)
- Kumu focus is also scriptable: `focus: #jack out 2;` (any selector, plus a degree). `focus-direction` takes `in`, `out` or `all` (default `all`). `focus: prompt;` is a "prompted mode" in which the reader sees a search box instead of the full map: each name they enter adds that element with its direct connections, and "out 3" changes the degree. The docs show focus expanding and contracting with an animated GIF. — [Kumu docs: Focus](https://docs.kumu.io/guides/focus)
- **TheBrain plex.** The active thought sits at the centre, with parents in a zone above, children below, and jump thoughts (lateral links that are neither parent nor child) to the left. Siblings are children that share a parent. Clicking any visible thought makes it active, and the plex regroups around it. — [TheBrain 12 User Guide (PDF)](https://assets.thebrain.com/documents/TheBrain12/TheBrain12-User-Guide_V9.pdf); [TheBrain Android help: Thought relationships](https://help.thebrain.com/androidphone/thoughtrelationships.html)
- TheBrain's "mapped links" area under notes is "a linear outline of what displays in the plex in normal view". It is a list mirror of the one-hop neighbourhood. — [TheBrain blog: Navigating beyond the plex](https://thebrain.com/blog/navigating-beyond-the-plex)
- **Neo4j Bloom.** Scope grows through scene actions typed into the search bar: "Expand selection" (everything directly connected), "Dismiss" (remove the selection), "Dismiss others" (remove everything not selected), "Clear Scene", and "Fit to selection" (zoom and centre). — [Neo4j Bloom guide: Search bar](https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/search-bar/)
- **Linkurious Enterprise.** Expand has a safeguard: when a node has too many neighbours, a popup asks the user to filter the retrieved neighbourhood by edge type and neighbour category, choose the most or least connected neighbours, and set the maximum number retrieved. Below `advanced.expandThreshold` / `advanced.supernodeThreshold`, all neighbours are expanded. Supernodes cannot be multi-expanded. — [Linkurious manual 3.1: Expand](https://doc.linkurious.com/user-manual/3.1/expand); [3.0 Expand](https://doc.linkurious.com/user-manual/3.0/expand)
- **Research model (van Ham and Perer 2009).** The paper is "Search, Show Context, Expand on Demand". Show Context computes a connected subgraph F of at most S nodes that contains the focus y and has maximal total interest. A greedy pass repeatedly pops the highest-DOI candidate from a heap and pushes its neighbours, in O(S log S). Expand on Demand adds only the top N most interesting hidden neighbours per click, and each further click adds N more. — [van Ham and Perer, IEEE TVCG 2009 (PDF)](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- In the same paper, fading edges leave nodes to show that more connections exist. Their invisible endpoints still take part in the layout, so fading edges to the same hidden node point at a single spot. The number of fading edges per node is capped, and each node shows the exact count of its neighbours. After an expand, "a new layout is computed based on the initial layout and the whole graph is then smoothly animated to its new position". — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)

### Inferences
- There are two models of depth. Hop-count (Obsidian, Kumu, Gephi ego) is simple but explodes on hubs. Budgeted interest-ranked growth (van Ham and Perer, Linkurious' "most connected, max N") stays readable. On a likeness map with dense shared-trait edges, a node budget plus ranking is probably safer than a raw hop slider.
- Kumu's prompted mode is the closest shipped analogue to "type a query and a cluster lights up": the map starts empty or scoped and grows from what the user types.
- The only animation spec found in a source is "relayout seeded from the previous layout, then animate". This keeps the user's mental map intact.

### Gaps
- Logseq page graph and Roam graph overview were not researched in this pass. Roam's graph overview is widely regarded as little-used, but I have no source for that.
- I found no official defaults for Obsidian's local depth or its incoming/outgoing/neighbour toggles. Recalled default depth 1: unverified.
- TheBrain docs I found do not state the "distant thoughts" setting or sibling limits, and do not describe the navigation animation.

## Global filters: do filtered-out nodes disappear, fade or collapse, and does the layout reflow?

### Takeaway
Shipped products split three ways. Some hide (Obsidian, Kumu Filter, Kumu Focus, Capacities type filter, Cytoscape's hide option). Some fade (Kumu Showcase, with tunable opacity). Some grey out (Linkurious "hidden" categories show light grey). Several mature tools offer *both*, as separate modes. Cytoscape defaults to select rather than hide. Gephi uses composable filter pipelines.

### Cited Findings
- **Obsidian filters panel:** "Search files", "Tags" toggle, "Attachments" toggle, "Existing files only" toggle, "Orphans" toggle. Groups are coloured by a search query ("New group", then a colour circle). Display options are "Arrows", "Text fade threshold", "Node size", "Link thickness" and "Animate" (time-lapse). Forces are "Center force", "Repel force", "Link force" and "Link distance". "Restore default settings" resets everything. Defaults are not documented. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Obsidian's graph search hides all non-matching nodes. Users have asked for a fade option ("Option to fade details on the graph instead of hiding them", show/fade/hide) and for highlight-in-place. — [Obsidian Forum: Fade instead of hide](https://forum.obsidian.md/t/option-to-fade-details-on-the-graph-instead-of-hiding-them/10837); [Enhanced graph search](https://forum.obsidian.md/t/enhanced-graph-search/113084)
- **Kumu Filter** hides elements, connections and loops based on their fields. In the Basic Editor, the user unchecks types and uses the rocket icon per field. "Also include" re-adds items hidden by the checkboxes. "But ignore" hides items and overrides both. In the Advanced Editor these are `include:` and `ignore:` selectors, plus `ignore-orphans: true|false`. Readers get a "filter control". — [Kumu docs: Filter](https://docs.kumu.io/guides/filter)
- **Kumu Showcase** fades instead of hiding: non-selected data becomes "translucent, fading it into the background". Modes are `!normal` (default: the selection plus connections between showcased elements), `!loose` (the selection plus neighbours) and `!strict` (only the selection). `foreground-opacity` and `background-opacity` are tunable, with an example of 1 and 0.1. Hovering any element gives a quick showcase. — [Kumu docs: Showcase](https://docs.kumu.io/guides/showcase)
- **Linkurious filter panel:** clicking the toggle next to a category hides all matching nodes, but "All 'hidden' nodes are displayed in light grey in the visualization". Clicking again restores them. — [Linkurious manual 4.0: Filter panel](https://doc.linkurious.com/user-manual/4.0/filter-panel); [2.9](https://doc.linkurious.com/user-manual/2.9/filter-panel)
- **Cytoscape:** a filter can either *select* the nodes and edges that pass, or *hide* the ones that fail. In RCy3, `hide` defaults to FALSE (select) and is "ignored if all nodes or edges are filtered out", a guard against an empty view. — [RCy3: createColumnFilter](http://cytoscape.org/RCy3/reference/createColumnFilter.html); [Cytoscape 2.0 manual](https://cytoscape.org/manual/Cytoscape2_0Manual.pdf)
- Cytoscape Web issue: removing a show-mode filter does not show the hidden elements again, while "Hide Selected" followed by "Show All" does restore visibility. The issue is recent, and shows that reversibility is easy to get wrong. — [cytoscape-web #834](https://github.com/cytoscape/cytoscape-web/issues/834)
- **Gephi:** the filter library has Topology filters (Degree Range, K-Core, Ego Network with a node ID and depth, giant component) and Attribute filters such as Partition (keep chosen values of a column). Filters stack in the Queries panel (for example, drag Degree Range under an INTERSECTION operator), and nesting order changes the result. — [Gephi tutorials: Using filters](https://seinecle.github.io/gephi-tutorials/generated-html/using-filters-en.html); [Gephi wiki: How to use filters](https://github-users.yhajoa.workers.dev/gephi/gephi-wiki-legacy/wiki/How-to-use-filters); [Mastering Gephi ch.5](https://www.oreilly.com/library/view/mastering-gephi-network/9781783987344/ch05s02.html)
- Gephi's k-brace plugin is a k-core variant that uses edge embeddedness (common neighbours) instead of degree. — [Gephi plugin: kbrace filter](https://gephi.org/desktop/plugins/kbrace-filter)
- **Capacities** (release 72, published 26 Oct 2026, so current): the graph can be filtered by object type, and deselecting all clears the filter. "Hide indirect links removes a link that only passes through a hidden object." Graphs can be opened from a collection, tag, query, object type or extended search. — [Capacities release 72](https://capacities.io/whats-new/release-72)
- **InfraNodus:** the Obsidian plugin advises selecting top (hub) nodes and hiding them "to reveal underlying ideas and latent topics", which manually removes hubs to expose structure. Metrics recalculate after removal. — [InfraNodus Obsidian plugin](https://community.obsidian.md/plugins/infranodus-graph-view); [InfraNodus: Network analysis docs](https://infranodus.com/docs/network-analysis)

### Inferences
- Layout behaviour after a filter is rarely documented. Hide-mode filters in force-directed apps (Obsidian, by observation) re-run the simulation, so the remaining nodes drift, while fade modes keep positions. This is my inference, not documented by Obsidian or Kumu. For a "map is a field" design, fade or showcase preserves spatial memory. Hide plus reflow does not.
- Kumu's three showcase modes (strict, normal, loose) map cleanly onto "matches only / matches plus edges among them / matches plus one-hop context". These are worth borrowing as a single control.
- Pairing a "hide" filter (structural scope, such as format) with a "showcase" (query emphasis) gives two distinct layers. Kumu and Linkurious both separate them this way.

### Gaps
- No source states whether Kumu's Filter reflows the layout.
- Neo4j Bloom's Filter and Slicer pages could not be fetched (404 on the URL tried), so whether filtered nodes grey out or disappear in Bloom is unverified here.
- Obsidian's default toggle values are not documented.

## Search to graph: highlight in place, dim, pan and zoom, or a result list?

### Takeaway
The common patterns are: a filter-as-search that hides everything else (Obsidian), camera moves to the hit (Capacities), query-coloured groups (Obsidian Groups), a suggestion list that then adds a result to the canvas (Bloom), and a ranked result table that is dragged onto the canvas while other matches get a halo (van Ham and Perer). Users of hide-style search are asking for highlight, dim and pan to fit instead.

### Cited Findings
- **Obsidian:** graph search hides non-matching nodes. The April 2026 request "Enhanced graph search" says this makes the graph "almost meaningless" next to normal search. It proposes a Focus or Highlight mode that pans and zooms to the matches, colours the match and possibly its direct links, and dims the rest. — [Obsidian Forum: Enhanced graph search](https://forum.obsidian.md/t/enhanced-graph-search/113084)
- The community plugin "Graph Type to Search" (June 2026) rings matches and dims the rest without hiding. Its dim-non-matches setting is on by default, and it does not recentre the camera yet. — [Obsidian Forum thread](https://forum.obsidian.md/t/enhanced-graph-search/113084); [Graph Type to Search plugin](https://community.obsidian.md/plugins/graph-type-to-search)
- Obsidian Groups (colour by query) are the main workaround for highlighting in place. A limitation: when a note belongs to several groups, the higher-priority group's colour wins, so membership is lost. — [Obsidian Forum thread](https://forum.obsidian.md/t/enhanced-graph-search/113084)
- An older request asks to separate the graph filter from the search bar, which suggests that one box doing both jobs confuses users. — [Obsidian Forum: Separate graph filter and search bar](https://forum.obsidian.md/t/separate-graph-filter-and-search-bar/27898)
- **Neo4j Bloom:** "search phrases" are saved aliases for parameterised Cypher, defined in a Perspective. "Graph patterns" use a near-natural grammar built from labels, relationship types and indexed property values. Detected terms produce candidate matches in a suggestions list, and the user picks one (TAB, click or ENTER) to run it. Full-text search is the fallback when no suggestion fits. "Fit to selection" zooms to the results. — [Bloom guide: Search bar](https://neo4j.com/docs/bloom-user-guide/current/bloom-visual-tour/search-bar/)
- **Capacities:** on the space graph, "search finds an object and moves the view to it". On the global graph, "the graph zooms in on it". With Pro, "you can type a search term and the graph narrows to what relates to that topic". — [Capacities release 72](https://capacities.io/whats-new/release-72)
- **Kumu:** prompted focus mode turns search into scope: typed names build the map. — [Kumu docs: Focus](https://docs.kumu.io/guides/focus)
- **van Ham and Perer:** the search box returns hits as a table (b). Each hit shows attributes and the size of its surrounding subgraph, which "prevents the user from selecting uninteresting singleton nodes". The size is capped above a threshold. The user drags a hit onto the canvas to load its context. "Nodes that match the users' initial search query are surrounded with a blue halo." Node size is mapped to normalised DOI. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- **Tana:** third-party comparisons say Tana has no traditional graph view, so search lives in "search nodes" (live queries) rather than on a canvas. These are vendor or third-party sources and may be dated. — [Capacities vs Tana](https://capacities.io/compare/tana); [Fabric comparison](https://fabric.so/comparison/capacities-vs-tana)

### Inferences
- The strongest user signal (Obsidian forum, 2026) is: highlight matches, dim the rest, pan and zoom to fit, and never silently hide. This lines up with Kumu Showcase and the halo in van Ham and Perer.
- Bloom's suggestion list shows how a typed facet-like query can be resolved into a structured filter before it runs ("wide font" becomes type-style=wide). Showing that interpretation back to the user explains what was matched.
- Showing the result size before committing (van Ham and Perer's subgraph-size column, Capacities' on-screen count) helps users avoid empty or overwhelming views.

### Gaps
- Heptabase: I found no documentation of graph or whiteboard search-to-canvas behaviour.
- Logseq and Roam search-on-graph behaviour was not researched.

## Faceted filtering UI: where does the filter UI live?

### Takeaway
Filters mostly live in a collapsible side panel docked on the canvas (Obsidian, Kumu settings, Linkurious filter panel, Gephi Queries panel). Category toggles that double as a legend appear in Linkurious, and colour-query "groups" act as a legend in Obsidian. Kumu exposes reader-facing controls (filter, showcase, focus) as on-map widgets separate from authoring.

### Cited Findings
- Obsidian has a floating settings panel on the graph with four collapsible sections: Filters, Groups, Display, Forces. — [Obsidian Help](https://obsidian.md/help/plugins/graph)
- Kumu splits authoring and reading. The settings icon on the right of the map holds Filter and Showcase (Basic Editor with checkboxes and a rocket-icon selector builder), the Advanced Editor holds `@settings` code, and readers get separate "filter control", "showcase control" and "focus control" widgets with preset options. — [Kumu Filter](https://docs.kumu.io/guides/filter); [Kumu Showcase](https://docs.kumu.io/guides/showcase); [Kumu Focus](https://docs.kumu.io/guides/focus)
- Linkurious has a filter panel listing categories with per-category toggle buttons. This works as a legend that is also a filter. — [Linkurious 4.0 Filter panel](https://doc.linkurious.com/user-manual/4.0/filter-panel)
- Gephi has a filter library tree that you drag into a Queries panel. Range filters use sliders, for example a Degree Range start of 3. — [Family Locket Gephi tutorial](https://familylocket.com/creating-gephi-network-graphs-part-3-adjusting-the-network-graph); [Gephi tutorials](https://seinecle.github.io/gephi-tutorials/generated-html/using-filters-en.html)
- Capacities has object-type filtering on the graph, and search with an object count sits top-right. — [Capacities release 72](https://capacities.io/whats-new/release-72)
- van Ham and Perer use a separate panel (d) where users "adapt the balance between different components of the DOI function and the size of the subgraph", exposing α, β, γ and S as sliders. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)

### Inferences
- The distinction between authoring and reading in Kumu is a useful guide for Fovica: a minimal reader-style control (a query box plus a strict/normal/loose scope) on the map, with full facet panels tucked away.
- A legend that doubles as a filter keeps colour meaning and filter state in one place, and suits a one-accent-colour design only if facet values are shown as text chips rather than colours.

### Gaps
- I did not find documented use of chips or range sliders on graph canvases in the PKM apps (Obsidian, Capacities, Heptabase). Their filter UIs are text query boxes and toggles.

## "Nothing matched", weak matches, and counts of hidden items

### Takeaway
Explicit communication is rare. Capacities shows an on-screen object count. Linkurious keeps hidden nodes visible in grey. Cytoscape refuses to hide when everything would be filtered out. van Ham and Perer put neighbour counts on every node and use fading stub edges for hidden links. No product researched shows a "partial match" gradient. Only the research model (search score inside the UI term) grades matches.

### Cited Findings
- Capacities: "The graph shows how many objects are on screen, next to search." — [Capacities release 72](https://capacities.io/whats-new/release-72)
- Cytoscape (RCy3): the `hide` option is "Ignored if all nodes or edges are filtered out". This empty-result guard leaves the view intact. — [RCy3 createColumnFilter](http://cytoscape.org/RCy3/reference/createColumnFilter.html)
- Linkurious: hidden nodes are shown in light grey, so excluded items stay countable. — [Linkurious 4.0 Filter panel](https://doc.linkurious.com/user-manual/4.0/filter-panel)
- van Ham and Perer: each node shows its exact neighbour count, fading edges hint at hidden neighbours (capped per node), and the result list shows the context size before selection. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- van Ham and Perer's User Interest term UI(x,z) is "the search score of a node for a particular textual query or the facets used in a faceted search". Nodes matching more criteria get higher relevance, which makes partial matches graded rather than binary. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- Obsidian: an empty or narrow search simply hides nodes. The forum complaint is that context disappears. — [Obsidian Forum: Enhanced graph search](https://forum.obsidian.md/t/enhanced-graph-search/113084)

### Inferences
- The pattern most transferable to Fovica is: graded match strength (from facet-overlap count) mapped to brightness, a "n of N shown" count beside the query box, and no hard hide when the result is empty (keep the field, say "no matches", and perhaps show the nearest partial matches).

### Gaps
- I found no product documentation of explicit "no results" empty states on a graph canvas (Obsidian, Kumu and Bloom all unverified).

## Visual analytics research: DOI, fisheye, ego networks, backbone extraction

### Takeaway
Furnas' DOI = a-priori interest − distance was adapted by van Ham and Perer to graphs. They add a user-interest term, diffuse interest across neighbours, extract a budgeted subgraph greedily, and expand with top-N. For edge-heavy similarity graphs, k-core and Serrano's disparity filter are the standard ways to keep a readable backbone. The disparity filter keeps locally significant edges per node, whereas a global weight threshold destroys multiscale structure.

### Cited Findings
- Furnas' generalised fisheye is DOI(x|y) = α·API(x) + β·D(x,y), with a-priori interest API and distance D from the focus y. In trees, DOI is strictly nested, so thresholding gives connected subtrees. In graphs it does not, and a threshold produces many disconnected fragments. — [van Ham and Perer 2009, citing Furnas](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- van Ham and Perer add user interest: DOI(x|y,z) = α·APIdiff(x) + β·UIdiff(x,z) + γ·D(x,y). Interest is diffused with APIdiff(x) = max(API(x), δ·max over neighbours n of 1/EI(e,x,n)·APIdiff(n)), where 0 ≤ δ < 1 is the diffusion factor and EI is edge interest. API is computed once, UI whenever the search terms change, and D whenever the focus changes. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- The paper argues that whole-graph overviews often aren't relevant to users with "semi-specific information needs". Its evaluation is a case study on more than 3 million legal citations, not a controlled user study. — [van Ham and Perer 2009](https://perer.org/papers/adamPerer-DOIGraphs-InfoVis2009.pdf)
- Ego network filtering (Gephi): pick a node and a depth. — [Gephi wiki](https://github-users.yhajoa.workers.dev/gephi/gephi-wiki-legacy/wiki/How-to-use-filters); [Mark Needham: centring a graph around a node](https://markhneedham.com/blog/2012/04/30/gephi-centring-a-graph-around-an-individual-node/)
- **Disparity filter** (Serrano, Boguñá and Vespignani, PNAS 106(16):6483–6488, 2009): a node-centric backbone extractor. Each edge is tested against a null model of uniform random weight assignment at each node, so each node effectively has its own threshold. Lowering α removes more edges progressively, giving a sparser backbone. The authors show that a global threshold destroys "the multiscale nature of more realistic networks". Known downsides are high centralisation, broad degree distributions and weak communities. The cograph package defaults to α = 0.05. — [Wikipedia: Disparity filter](https://en.wikipedia.org/wiki/Disparity_filter_algorithm_of_weighted_network); [Coscia, Atlas for the Aspiring Network Scientist](https://arxiv.org/pdf/2101.00863); [cograph disparity_filter](https://rdrr.io/cran/cograph/man/disparity_filter.html); [arXiv 0907.2393](https://arxiv.org/pdf/0907.2393)
- k-core (Gephi Topology filter) keeps the subgraph in which every node has degree ≥ k. k-brace uses embeddedness instead. — [Gephi kbrace plugin](https://gephi.org/desktop/plugins/kbrace-filter); [Mastering Gephi ch.5](https://www.oreilly.com/library/view/mastering-gephi-network/9781783987344/ch05s02.html)

### Inferences
- Fovica's query fits the UI(x,z) term directly: facet-overlap with the query is UI, likeness to the currently viewed reference is a D-like proximity, and corpus-level salience is API. A budget S, for example 20–40 lit nodes, with greedy connected extraction would give "a cluster lights up" without hand-tuning depth.
- For shared-trait edges, a per-node significance filter (disparity-style) or a top-k-per-node rule keeps each reference's strongest likenesses visible without hub domination. A single global threshold would wipe out sparse regions.

### Gaps
- I did not fetch primary sources for Furnas (1986) or Shneiderman's mantra ("overview first, zoom and filter, then details on demand", 1996). The van Ham and Perer paper frames itself as an alternative to overview-first, but I have no direct quotation here.
- I did not fetch the exact disparity-filter formula, α_ij = 1 − (k−1)∫₀^{p_ij}(1−x)^{k−2}dx, from the primary paper. It is recalled from the literature, so verify it before use.

## What users praise or complain about

### Takeaway
The complaints cluster on Obsidian: search hides context, settings are not saved per local graph, group colours override each other, and search and filter share one box. Positive patterns users ask for, or build plugins for, are dim-not-hide, ring highlights and pan to the result.

### Cited Findings
- "Graph view search acts as a filter that hides non-matching nodes", which strips context (April 2026). — [Obsidian Forum: Enhanced graph search](https://forum.obsidian.md/t/enhanced-graph-search/113084)
- Users request fade instead of hide. — [Obsidian Forum](https://forum.obsidian.md/t/option-to-fade-details-on-the-graph-instead-of-hiding-them/10837)
- Users request type-to-search that highlights and pans without filtering. — [Obsidian Forum: Type to search in graph view](https://forum.obsidian.md/t/type-to-search-when-in-graph-view/19171)
- Users request persistent local-graph settings. — [Obsidian Forum](https://forum.obsidian.md/t/persistent-settings-from-local-graph-save-local-graph-settings/11195?page=3)
- Users ask to exclude specific tags or notes, which shows that exclusion syntax is undiscoverable. — [Exclude a specific tag](https://forum.obsidian.md/t/exclude-a-specific-tag-from-the-graph-view/33842); [Disable/hide notes from graph view](https://forum.obsidian.md/t/disable-hide-notes-from-graph-view/2287)
- Groups do not show multi-membership: the higher-priority group wins. — [Obsidian Forum thread](https://forum.obsidian.md/t/enhanced-graph-search/113084)
- Users report that the local graph proves more useful than the global "hairball". — [XDA](https://www.xda-developers.com/ignored-obsidian-graph-view-for-years-but-i-was-looking-at-the-wrong-graph/)
- Cytoscape Web: removing a filter fails to unhide elements, a reversibility bug. — [cytoscape-web #834](https://github.com/cytoscape/cytoscape-web/issues/834)

### Inferences
- The recurring user wish is for search to *emphasise* within the whole graph, not *replace* it. Hide-mode filtering is fine for deliberate structural scoping, such as format = poster, but not for exploratory queries.

### Gaps
- Reddit PKM threads were not sampled in this pass, so the sentiment evidence is weighted towards the Obsidian forum.
- I found no user feedback on Kumu, Bloom or Linkurious filtering.
