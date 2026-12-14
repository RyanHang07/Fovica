# Grouping nodes in network-graph, knowledge-graph and mind-map programs

Research date: 2026-11-17. Scope: how real products form groups, draw them, collapse them, label them and keep them stable, plus what published research says about drawing groups in node-link diagrams. Method: about 20 search and fetch calls, using official docs first and forum or issue threads second. Products with no reliable source found are listed under Gaps, not filled in from memory.

## 1. What grouping mechanism does each product use, and how is it drawn?

### Takeaway
Real products use four ways to form groups. (a) Colour by a query or attribute, with no geometry: Obsidian, InfraNodus, Gephi, Neo4j Bloom categories, TheBrain tags. (b) Automatic community detection, nearly always Louvain modularity, coloured and pulled together by ForceAtlas2: Gephi, InfraNodus. (c) User-drawn containers: Heptabase sections, yEd groups, Cytoscape compound nodes, XMind boundaries. (d) Aggregation into a meta-node: yEd closed groups, Linkurious node grouping, Neo4j Bloom "group", Gephi's legacy group-by-partition. Kumu is unusual: a "cluster" is not a region but a set of generated hub elements, one per field value, that pull members together through real links. Almost no PKM graph view (Obsidian, Logseq) draws a group region or hull. Grouping there is colour only.

### Cited Findings
**Obsidian (graph view, core plugin)**
- Groups are defined by a search query plus a colour. The help page puts it as "Create groups of notes to distinguish them from each other using color". Each group uses the full search syntax, and you click the circle to pick its colour. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- The help page does not say how groups are ordered or which group wins when a note matches more than one. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Layout is a plain force simulation with four sliders: Center force, Repel force, Link force and Link distance. No force acts per group. "Text fade threshold" controls label opacity. Node size grows with incoming links. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- Colour groups shipped in v0.11.0. The release note reads "You can divide nodes in graph view into groups based on queries, and customize the color of each group" (quoted in a June 2021 forum thread). — [Obsidian forum: Visual Groups in Graph View](https://forum.obsidian.md/t/visual-groups-in-graph-view/19093)
- Users have asked for a slider that adds a pulling force among members of a group, because colour groups do not affect layout. — [Obsidian forum: Slider for force among group members](https://forum.obsidian.md/t/slider-for-force-among-group-members-in-graph-view/73925) (title and URL only; thread body not read)

**Gephi (desktop, open source)**
- The usual workflow: run Statistics, then Modularity (the Louvain method). This writes a "Modularity Class" attribute to each node. Then go to Appearance, Nodes, Colour, Partition, and choose Modularity Class, which gives each community a random colour. Size nodes by degree, then run ForceAtlas2. — [Gephi tutorial (Alliance Canada, 2016)](https://docs.alliancecan.ca/mediawiki/images/f/fc/Gephi201603.pdf); [Gephi quickstart](https://gephi.org/quickstart)
- One tutorial found that resolution 1.0 gave about 5 communities on one dataset and about 35 on a larger one. The community count depends on the data and on the resolution setting. — [Gephi tutorial (2016)](https://docs.alliancecan.ca/mediawiki/images/f/fc/Gephi201603.pdf)
- In ForceAtlas2, communities show up as spatial groups. Its LinLog mode, based on Noack's work, gives a visual reading of modularity and sharpens cluster separation. — [Jacomy et al., ForceAtlas2, PLoS ONE 2014](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0098679)
- Gephi 0.9 merged the Ranking and Partition modules into one "Appearance" tab. — [Stack Overflow answer (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/35215145/gephi-0-9-0-partition-panel)
- Older Gephi (0.7/0.8) had "group by partition", which created meta-nodes as parents of the matching nodes and could be expanded and contracted. Bug reports from that time describe trouble with unbalanced hierarchies and with ungrouping after deletes. A third-party "Groups by Partition" plugin now builds a new workspace in which each node aggregates one colour group. — [Launchpad bug 658385](https://bugs.launchpad.net/bugs/658385); [Gephi Cookbook: metanodes](https://subscription.packtpub.com/book/cloud-and-networking/9781783987405/8/ch08lvl1sec94/expanding-and-contracting-subgraphs-in-metanodes); [Group partition plugin](https://gephi.org/desktop/plugins/group-partition-gephi-plugin); [Medium write-up](https://medium.com/@vespinozag/groups-by-partition-plugin-for-gephi-each-node-is-the-aggregation-of-a-group-of-nodes-dd498409732f)

**InfraNodus (web, text-network analysis)**
- Uses Louvain modularity (Blondel et al.). Words that often appear together fall into the same community and get a distinct colour. Members are pulled together by Force Atlas. Node size shows betweenness centrality. Clusters are also listed in an Analytics panel. — [InfraNodus: How it works](https://infranodus.com/about/how-it-works); [InfraNodus: Text network analysis](https://infranodus.com/docs/text-network-analysis)
- InfraNodus reports a modularity score as a readability signal: above 0.4 means the clusters are distinct. Another page says above 0.4 is medium and above 0.65 is high. It finds "structural gaps" between distant clusters. — [InfraNodus docs](https://infranodus.com/docs/network-analysis) (vendor-only sources)

**Kumu (web)**
- A cluster creates "new elements to represent each possible value for a field of your choice" and connects each element to its value or values. Advanced syntax: `@settings { cluster: "Field"; }` or `cluster: selector by "Field" as "Type";`, with multiple rules separated by commas. Kumu reuses an existing element if one has the same label and type. — [Kumu docs: Clustering](https://docs.kumu.io/guides/clustering.md)
- For multi-value fields such as Tags, "Flags" draw coloured arcs around an element, one per value, with `flag-size` and `flag-offset`. This is a way to show membership in more than one group without hulls. — [Kumu docs: Flags](https://docs.kumu.io/guides/decorate/flags)

**Heptabase (desktop whiteboards)**
- A section is a named, coloured container that you create from a selection (right-click, then Create Section, or Cmd/Ctrl+G). Sections can nest, and the whiteboard's table of contents shows the section hierarchy. The docs pitch sections as staying readable when a crowded board is zoomed out. — [Heptabase wiki: Sections](https://wiki.heptabase.com/section)
- Scale guidance: move to sub-whiteboards once a layer has more than about 100 cards that are already organised into sections. — [Heptabase wiki: Organize knowledge & projects](https://wiki.heptabase.com/organize-knowledge-and-projects)

**yEd (desktop diagram editor)**
- A group node "contains another graph". You create one from a selection, or Shift-drag nodes onto an open group. Groups nest into a tree under the root graph. You can Ungroup one level or Ungroup All. "View Group Content" shows a group's contents on their own in the main view. — [yEd manual: Grouping Support](https://yed.yworks.com/support/manual/hierarchy.html)
- Automatic grouping can create groups as "Opened Group", "Closed Folder" or "None". — [yEd: Automatic Grouping](https://yed.yworks.com/?p=174)

**Cytoscape.js (compound nodes) and Bilkent extensions**
- fCoSE has "full support for compound graphs". It takes fixed-position, alignment and relative-placement constraints and claims to run "up to 2 times as fast as CoSE" (no benchmark given). `nestingFactor` (default 0.1) scales the ideal length of edges that cross nesting levels. — [cytoscape.js-fcose README](https://github.com/iVis-at-Bilkent/cytoscape.js-fcose)

**Neo4j Bloom / Explore (Aura, Desktop)**
- Categories are defined in the Perspective and assigned in list order. The first matching category styles the node, and a legend panel lists them. Ad-hoc grouping: select two or more nodes and choose Group from the context menu to merge them into "one visually distinct larger node". Relationships between the same pair of nodes can also be grouped into one arrow with a count, and double-clicking it shows the types inside. — [Neo4j Explore: Scene interactions](https://neo4j.com/docs/aura/explore/explore-visual-tour/scene-interactions/); [Bloom: Perspective creation](https://neo4j.com/docs/bloom-user-guide/current/perspectives/perspective-creation/)

**Linkurious Enterprise / Ogma**
- Grouping is rule-based on one property within the chosen categories (one or more properties since 4.1). Rules are shared across users. Groups are collapsed by default, and double-clicking toggles them. Expand, queries and custom actions still work on a grouped node. — [Linkurious user manual 4.1: Node grouping](https://doc.linkurious.com/user-manual/4.1/nodegrouping); [Linkurious blog: Node grouping](https://linkurious.com/blog/node-grouping/)
- Ogma, Linkurious's library, also supports manual visual grouping. Drag a node onto a node to make a group, drag a group onto a node to add it, and drag one group onto another to merge them. — [Ogma example: visual grouping manual](https://doc.linkurious.com/ogma/5.3/examples/visual-grouping-manual.html)

**TheBrain**
- Thoughts carry user-defined Types and Tags, both with colours and icons. They are told apart by shape: Types have rounded sides and Tags have chamfered corners. — [TheBrain: Tagging emotions](https://www.thebrain.com/tagging-emotions)

**XMind (mind map)**
- A Boundary is a closed area around a set of sibling subtopics. Topics under different parents cannot share a boundary, and the central topic and floating topics cannot have one. Shortcut: Ctrl+B. A Summary is a bracket plus a summary topic over a run of siblings. Relationships can connect topics and boundaries. — [XMind help: Boundary](https://xmind-help.github.io/en/boundary.html); [XMind user guide: Boundary](https://xmind.com/user-guide/boundary-new); [XMind help: Relationship](https://xmind-help.github.io/en/relationship.html)

**Logseq**
- I found no official docs on graph grouping. Users can hide pages with `exclude-from-graph-view:: true`. Forum users call the graph "not very useful" and note that it shows pages, not blocks. — [Logseq discuss: graph tag](https://discuss.logseq.com/tag/graph); [Logseq: Predictable graph layout](https://discuss.logseq.com/t/predictable-graph-layout-and-journal-nodes/3431)

### Inferences
- Among PKM tools, colour-by-query (Obsidian) is the norm, but it never touches layout. Colour groups can be scattered across the canvas, and the user-requested "force among group members" slider points straight at this gap. Fovica's named clusters should drive layout, not only colour.
- Kumu's approach of adding hub nodes, one per attribute value, gives cluster cohesion "for free" from an ordinary force layout and gives each group a natural anchor for its label. It suits trait-based clusters like Fovica's facet vocabulary.
- Container approaches (Heptabase, yEd, XMind) all require exclusive, hierarchical membership. XMind enforces this. A node in several groups needs overlays (flags, BubbleSets, LineSets), not containers.

### Gaps
- Roam Research, Tana, Are.na, Graph Commons, MindNode, MindMeister and Miro/FigJam mind maps: I found no primary documentation on group behaviour within budget. Not covered.
- Cytoscape desktop "Groups" (collapse to a single node or compound view, meta-edge attribute aggregation): the manual URL returned 404. Unverified.
- Obsidian's rule for a note that matches more than one group is undocumented. Community belief is that the first matching group wins (unverified).
- Kumu docs do not describe how clusters are drawn, labelled or laid out beyond the generated elements.

## 2. Which products collapse or expand groups, and how do they show a collapsed group's size and outside edges?

### Takeaway
Collapse is common in analyst and diagram tools (yEd, Cytoscape.js expand-collapse, Linkurious, Neo4j Bloom, legacy Gephi). It is absent in PKM graph views. Edge handling is the hard part. yEd redirects every original edge to the closed node one by one, which users complain creates clutter. Cytoscape.js expand-collapse and Bloom can merge parallel edges into one meta-edge. Bloom shows a count on the merged edge. None of the documentation I read sizes a collapsed node by member count automatically. yEd users must resize closed groups by hand.

### Cited Findings
- yEd: when a group closes, its contents are moved into it and "are no longer accessible". The original edges are replaced by edges to the closed group node and restored when it opens. Closed groups can optionally show an image of their contents. — [yEd manual: Grouping Support](https://yed.yworks.com/support/manual/hierarchy.html)
- yEd Q&A: closing a group does not collapse edges. With many crossing edges, each is drawn separately. Labels shift when groups open and close, and yEd cannot pin them. A closed group's size must be enlarged by hand. A preference called "Synchronize Open and Closed Group Label" copies the label across. — [yEd Q&A: simple group folding](https://yed.yworks.com/support/qa/12601/how-to-get-simple-group-folding-working); [yEd Q&A: edge labels change position](https://yed.yworks.com/support/qa/2011/changing-position-edge-labels-opening-closing-group-nodes); [yEd Q&A: expanding adds line bends](https://yed.yworks.com/support/qa/685/expanding-group-node-adds-unnecessary-line-bends)
- The yFiles library, which is commercial and separate from yEd, has a "Folding With Merged Edges" demo that merges edges into folder nodes. — [yFiles demo](https://www.yfiles.com/demos/application-features/folding-with-merged-edges/)
- cytoscape.js-expand-collapse (README marks it "no longer being maintained"):
  - Edges touching a collapsed node become meta-edges (class `cy-expand-collapse-meta-edge`).
  - `groupEdgesOfSameTypeOnCollapse` merges edges by the type in `edgeTypeInfo`. Each merged edge has a `directionType` of uni- or bidirection.
  - The plus/minus cue is configurable (`expandCollapseCuePosition`, `expandCollapseCueSize`).
  - After a toggle, `layoutBy` reruns a layout, and the README recommends cose-bilkent with `randomize:false` to preserve the mental map.
  - `fisheye: true` makes room around an expanded node. Changes animate over `animationDuration` (default 1000 ms).

  — [cytoscape.js-expand-collapse](https://github.com/iVis-at-Bilkent/cytoscape.js-expand-collapse)
- Neo4j Bloom: grouped nodes become one larger node, but their relationships to other nodes "are displayed individually". Separately, parallel relationships can be merged into one arrow labelled with a count. — [Neo4j Explore: Scene interactions](https://neo4j.com/docs/aura/explore/explore-visual-tour/scene-interactions/)
- Linkurious: groups are collapsed by default and double-click toggles them. Queries and expand still work on the group node. — [Linkurious manual 4.1](https://doc.linkurious.com/user-manual/4.1/nodegrouping)

### Inferences
- For Fovica's roughly 10 clusters across thousands of nodes, the useful pattern is collapse to one meta-node per cluster. Size it by member count, which you must build yourself because no tool does it by default. Draw one weighted meta-edge per cluster pair, not N redirected edges, to avoid yEd's known clutter. Show a count badge as Bloom does.
- Keep the expanded state's positions and rerun only an incremental, non-random layout on toggle (the cose-bilkent `randomize:false` advice).

### Gaps
- No source here confirms how any product sizes a collapsed node by member count, or encodes aggregate edge weight as thickness.

## 3. How do products label groups?

### Takeaway
Documentation on group-label placement is thin. Documented behaviours: Heptabase section titles sit on the container and stay legible when zoomed out. yEd group labels sit on the group node's header and move unpredictably on open and close. GMap writes large country labels inside the regions, and an evaluation found those labels made groups more memorable. Obsidian has only per-node "text fade" by zoom, and no group labels at all.

### Cited Findings
- Heptabase recommends sections because a crowded whiteboard is hard to read at a glance, and sections keep the structure visible when zoomed out. — [Heptabase wiki: Sections](https://wiki.heptabase.com/section)
- Obsidian: "Text fade threshold" controls the transparency of node names. There is no group label feature. — [Obsidian Help: Graph view](https://obsidian.md/help/plugins/graph)
- yEd: label positions change when groups open or close, and you cannot tell yEd where to put them. — [yEd Q&A](https://yed.yworks.com/support/qa/2011/changing-position-edge-labels-opening-closing-group-nodes)
- Jianu et al. (TVCG 2014): GMap's prominent group labels improved memorability, and a slightly modified GMap could beat BubbleSets on membership tasks. — [Jianu et al. 2014 (PDF)](https://openaccess.city.ac.uk/15379/1/paper_TVCG2014_groupinfo.pdf)
- Kumu: when elements are sized by a value, labels scale with them. Fix this with `element-font-size` in `@settings`. — [Kumu FAQ: label size](https://docs.kumu.io/frequently-asked-questions/how-do-i-control-label-size-while-scaling-element-size)

### Inferences
- A workable pattern, inferred from the GMap result and Heptabase: put one large cluster label inside each region at overview zoom. Fade it out as node labels fade in (semantic zoom). Place it at the region's centroid or largest empty area.

### Gaps
- I found no product documentation that describes collision handling for group labels or a zoom threshold for switching group labels to node labels.

## 4. Do products keep group positions stable across sessions, edits and filters?

### Takeaway
Stability is mostly unsolved in PKM graph views and gets the most complaints. Obsidian users repeatedly ask to save and restore colour groups and graph settings (presets). Logseq users complain about unpredictable layouts. Library-level tools offer the building blocks for stability: incremental layouts, fixed-node constraints and deterministic seeds.

### Cited Findings
- Obsidian forum: users say rebuilding colour groups each time is "much too laborious" and ask for saved presets and switchable group sets. Requests for predefined colour groups were merged into a long-running presets thread. Colour groups do not carry over to new local graphs, and a community plugin copies them across. Workspaces do not save graph filters. — [Graph View presets thread](https://forum.obsidian.md/t/graph-view-presets-to-save-and-load-filters-display-settings/8131?page=2); [Predefined color groups](https://forum.obsidian.md/t/predefined-color-groups-graphview-for-easy-switching-between-them/13257.md); [Colour groups for global and local](https://forum.obsidian.md/t/colour-group-settings-apply-to-both-global-and-local-graphs/12709/12)
- Logseq discuss has a thread titled "Predictable graph layout and journal nodes" asking for layout stability. — [Logseq discuss](https://discuss.logseq.com/t/predictable-graph-layout-and-journal-nodes/3431) (thread body not read)
- fCoSE supports `fixedNodeConstraint` and incremental layout (`randomize:false` with `quality:"proof"`, `initialEnergyOnIncremental` 0.3), which can keep existing positions while adding nodes. — [cytoscape.js-fcose README](https://github.com/iVis-at-Bilkent/cytoscape.js-fcose)
- ForceAtlas2 is designed as a continuous layout. It runs while the user interacts, so new nodes settle into an existing arrangement instead of forcing a full reshuffle. — [Jacomy et al. 2014](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0098679)
- The GMap follow-up work notes that GMap and SOM countries are often fragmented into several disconnected regions, which led to methods that force contiguous regions. — [Kobourov, Pupyrev, Simonetto: contiguous regions](https://experts.arizona.edu/en/publications/visualizing-graphs-as-maps-with-contiguous-regions/)

### Inferences
- For Fovica: persist cluster positions (anchors or centroids) and run only incremental layout around them when nodes are added. Treat filters as fading or hiding nodes, never relayout, so the mental map holds. Users treat lost group configuration as a top complaint.

### Gaps
- I found no product docs stating how Gephi, Kumu or Bloom persist layouts across sessions (Gephi saves positions in .gephi project files, but this is unverified here).

## 5. What does published research say works for showing groups in node-link diagrams?

### Takeaway
Overlaying groups on a node-link diagram costs some accuracy compared with plain node colouring. Among overlays, BubbleSets was best for judging membership (Jianu 2014). GMap's filled regions and big labels help memory. LineSets keeps clutter low, and one study found it beat BubbleSets on membership tasks. "Set-first" layouts that give groups priority over the network (EulerView, SetNet) answer group questions faster than "network-first" overlays (BubbleSets, KelpFusion, LineSets), at the cost of network fidelity. Group-in-a-box gives each cluster its own treemap rectangle sized by node count. It is very readable for about 10 groups but sacrifices showing ties between groups unless you use the force-directed or croissant variants.

### Cited Findings
- BubbleSets (Collins, Penn, Carpendale, IEEE TVCG 15(6), 2009) draws a continuous, possibly concave isocontour around each set's members over an existing layout, without disrupting it, at interactive speeds. — [Innovis: BubbleSets](https://innovis.cpsc.ucalgary.ca/Research/BubbleSets); [PubMed 19834166](https://www.pubmed.gov/19834166/)
- GMap (Gansner, Hu, Kobourov, PacificVis 2010) draws clusters as map "countries", with outer borders that follow the vertex sets and inner borders that twist like real ones. It is implemented as Graphviz `gvmap`. — [GMap arXiv 0907.2585](https://arxiv.org/pdf/0907.2585); [gvmap man page](https://www.mankier.com/1/gvmap)
- Jianu, Rusu, Hu, Taggart (TVCG 2014) compared node colouring, GMap, BubbleSets and LineSets. Adding group encodings costs some accuracy on network tasks. BubbleSets was best for membership tasks. GMap's labels helped memorability, and a modified GMap could beat BubbleSets. — [Jianu et al. 2014 (PDF)](https://openaccess.city.ac.uk/15379/1/paper_TVCG2014_groupinfo.pdf)
- Rodgers et al. (Information Sciences 2016, crowdsourced) compared BubbleSets, KelpFusion, LineSets, EulerView and SetNet. Set-first methods (EulerView, SetNet) were faster than network-first ones. The tradeoff is framed as which layer gets "spatial rights". — [Aalto research record](https://research.aalto.fi/en/publications/a-task-based-evaluation-of-combined-set-and-network-visualization/); [Paper PDF](https://acris.aalto.fi/ws/portalfiles/portal/11745721/1_s2.0_S002002551630384X_main.pdf)
- Saket et al. (EuroVis 2016): node-link-group visualizations (BubbleSets, LineSets, GMap, KelpFusion) were rated more enjoyable than plain node-link diagrams. — [Eurographics DL](https://diglib.eg.org/bitstreams/0d6a6540-6fee-4b6d-8918-3aa4f34edc64/download)
- Group-in-a-Box (Rodrigues, Milic-Frayling, Smith, Shneiderman, Hansen, 2011) places each cluster in a treemap rectangle sized by vertex count and lays out nodes inside with Fruchterman-Reingold or Harel-Koren. Chaturvedi et al. (CGF 2014) added Croissant-Doughnut and force-directed box arrangements based on ties between clusters (the latter costs space). The reference implementation is in NodeXL, with heuristics for picking a variant. — [UMD DRUM PDF](https://api.drum.lib.umd.edu/server/api/core/bitstreams/1e703b24-f2c2-43ab-a038-1fb22004d96f/content); [CGF 2014 record](https://diglib.eg.org/handle/10.1111/v33i8pp052-068)

### Inferences
- For Fovica (about 10 exclusive named clusters, likeness edges), GMap-style background regions with large in-region labels at overview zoom, plus clusters compacted by layout (Louvain/ForceAtlas2-style or cluster-anchor forces), fit both the "night atlas" direction and the evidence on memorability. If assets can belong to more than one trait group (facets), show the secondary membership as an on-demand BubbleSet or LineSet overlay for the selected facet, not as permanent hulls.
- Group-in-a-box is a strong option for a deterministic, stable "home" view, but it hides likeness between clusters unless you use the force-directed box variant.

### Gaps
- I did not read the full papers. Effect sizes and task details come from abstracts and summaries.
- No direct KelpFusion versus GMap comparison was found.

## 6. Which patterns have users praised or complained about?

### Takeaway
Praise centres on colour-by-query being simple (Obsidian) and on sections staying readable when zoomed out (Heptabase). Complaints centre on lost or non-persistent group configuration (Obsidian presets), colour groups that do not affect layout (Obsidian force request), graph views that are not useful or not predictable (Logseq), and clutter from edges redirected on folding (yEd).

### Cited Findings
- Praise: a user asking for coloured themes called query-based colour groups "the exact solution" (June 2021). — [Obsidian forum: Visual Groups](https://forum.obsidian.md/t/visual-groups-in-graph-view/19093)
- Complaint: rebuilding colour groups is laborious; users ask for saved presets and workspace-like graph configurations. One user calls this their most important feature request. — [Obsidian presets thread](https://forum.obsidian.md/t/graph-view-presets-to-save-and-load-filters-display-settings/8131?page=2)
- Request: colour disconnected clusters automatically (2020 thread, moved to feature requests). — [Obsidian forum: Colored clusters](https://forum.obsidian.md/t/graph-view-colored-clusters/1038)
- Complaint: the Logseq graph view is "not very useful" and shows only pages. — [Logseq discuss: graph](https://discuss.logseq.com/tag/graph)
- Complaint: in yEd, each crossing edge of a closed group is drawn separately, and labels and edge bends shift on expand. — [yEd Q&A](https://yed.yworks.com/support/qa/12601/how-to-get-simple-group-folding-working); [yEd Q&A: line bends](https://yed.yworks.com/support/qa/685/expanding-group-node-adds-unnecessary-line-bends)

### Inferences
- The recurring user need is groups that are persistent, layout-affecting and labelled. Colour alone is seen as a stopgap.

### Gaps
- I did not survey Reddit (r/ObsidianMD, r/PKMS) or app-store reviews within budget.
