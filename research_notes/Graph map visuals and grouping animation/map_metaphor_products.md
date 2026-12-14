# Map-metaphor products: how shipped "maps of X" draw territories, labels and zoom

Scope note: GMap, BubbleSets, Obsidian and Kumu basics are already covered in `reports/Graph app node readability patterns.md` and are not repeated. About 22 tool calls were used. Several primary pages failed (everynoise.com returned 403, Nomic's "about topics" and "how to read a data map" returned 404, the PixPlot DHLab page now redirects), so some items rest on secondary sources and are flagged as such.

## 1. Embedding and "atlas" products: how they draw clusters, label them and handle many points

### Takeaway
The embedding-atlas tools share one recipe: a point cloud (with no region fill, or a very faint one), **hierarchical cluster labels that appear by zoom level** (2 to 3 layers), and label collision resolved with coarse labels winning. DataMapPlot documents the most concrete numbers. Its interactive labels run from 12 to 36 px on screen with a thick 8 px outline in the background colour, and its optional cluster polygons sit at 10% opacity. Its static mode adds a KDE "glow" under the points as a soft density terrain.

### Cited Findings
**DataMapPlot (Leland McInnes, maintained)**
- Interactive output is an HTML file rendered with deck.gl. `create_interactive_plot` takes one label array per layer, ordered from finer clusters to broader ones (the example passes three layers). Overlapping labels are avoided, and some labels "only appear once you zoom in" — [DataMapPlot interactive intro](https://datamapplot.readthedocs.io/en/latest/interactive_intro.html)
- `render_html` defaults: `min_fontsize=12`, `max_fontsize=24`, `text_min_pixel_size=12.0`, `text_max_pixel_size=36.0`, `text_outline_width=8`, `text_outline_color="#eeeeeedd"` (switched to black in darkmode), `font_family="Roboto"`, `font_weight=600`, `line_spacing=0.95`, `text_collision_size_scale=3.0`, `point_radius_min_pixels=0.01`, `point_radius_max_pixels=24`, `point_hover_color="#aa0000bb"`, `cluster_boundary_line_width=1.0`, `initial_zoom_fraction=1.0` — [DataMapPlot interactive API](https://datamapplot.readthedocs.io/en/latest/api_interactive.html)
- `create_interactive_plot` defaults: `noise_label="Unlabelled"`, `noise_color="#999999"`, `color_label_text=True`, `label_wrap_width=16`, `cluster_boundary_polygons=False`, `polygon_alpha=0.1`, `hierarchical_collision_priority=True`, `enable_topic_tree=False`, `use_medoids=False` (this affects both label placement and palette colour), `cvd_safer=False`, `darkmode=False` — [DataMapPlot interactive API](https://datamapplot.readthedocs.io/en/latest/api_interactive.html)
- Static `render_plot` and `create_plot` defaults: `add_glow=True`, with `glow_keywords={"kernel": "gaussian", "kernel_bandwidth": 0.25}` (a KDE glow under the scatter). Also `min_font_size=4.0`, `max_font_size=24.0`, `min_font_weight=200`, `max_font_weight=800`, `dynamic_label_size=False`, `dynamic_label_size_scaling_factor=0.75`, `label_margin_factor=1.5`, `point_size=1`, `label_over_points=False`, `color_label_arrows=True`. By default, labels sit in **rings around the map** joined to clusters by arrows. `label_base_radius` sets the innermost ring, and `label_direction_bias` controls the east-west preference (1.0 is uniform). With `label_over_points=True`, labels go on top of clusters and are adjusted with pylabeladjust — [DataMapPlot static API](https://datamapplot.readthedocs.io/en/latest/api_static.html)
- The demo uses `font_family="Playfair Display SC"`, a serif small-caps face, for an atlas feel — [DataMapPlot interactive intro](https://datamapplot.readthedocs.io/en/latest/interactive_intro.html)

**Nomic Atlas (commercial, maintained)**
- Topics are hierarchical, with "either 2 or 3 levels" depending on dataset size. Depth 1 is the broadest. "Zooming into the map reveals more specific labels; zooming out of the map hides these specific labels." Labels are switched on with a "Show Nomic Topic labels" toggle. The map can be recoloured by topic at broad, medium or specific depth, and dataset editors can rename labels in the map — [Nomic Topic Modeling docs](https://docs.nomic.ai/atlas/data-maps/topic-modeling), [Nomic capabilities: topics](https://docs.nomic.ai/atlas/capabilities/topics) (via search summary; direct fetch of the "about topics" page returned 404)
- The tech report says labels are generated per cluster by an LLM — [Atlas tech report](https://static.nomic.ai/atlas_tech_report.pdf) (via search summary, not read directly)

**cosmos.gl / Cosmograph (maintained, MIT, `@cosmos.gl/graph`)**
- A GPU force layout and renderer for "hundreds of thousands of points and links". Both simulation and drawing run in shaders, and v3.0 moved from regl to luma.gl (WebGL 2). v2.0 added a point-clustering force (`setPointClusters`, `setClusterPositions`, `setPointClusterStrength`). It has an animated `transitionDuration` (default 800 ms, `CubicInOut`) for changes in position, colour and size, and a GPU collision force — [cosmos.gl repo](https://github.com/cosmograph-org/cosmos)

### Inferences
- DataMapPlot's defaults amount to a coherent "map label" spec Fovica could copy almost directly: 12 to 36 px screen-space clamp, a thick translucent halo in the ground colour (8 px), weight 600, labels coloured by cluster, coarse layers winning collisions, and region fill at about 0.1 alpha or none. In a night-atlas palette, the halo becomes a near-black at about 85% alpha.
- The KDE glow (Gaussian, bandwidth 0.25 in data units) is the cheapest "terrain" treatment. A blurred density layer under the dots reads as land without hard borders, which suits about 10 soft clusters better than Voronoi polygons do.
- None of these tools draws edges in its map view. Cosmograph is the exception, because it is a graph tool. The "atlas" feel comes from labels and density, not from links.

### Gaps
- TensorFlow Embedding Projector, Graphistry, Latent Scope, Apple's Embedding Atlas and BERTopic's `visualize_documents` were not researched in this round because of the call budget. (Inference, not verified: BERTopic now delegates its data-map output to DataMapPlot.)
- Nomic's exact zoom thresholds and fonts were not found.

## 2. Hand-crafted or generated "maps of X": how territories are made and labels placed

### Takeaway
anvaka's Map of GitHub is the clearest shipped example of "data as a country map". It is a real MapLibre style with filled country polygons, place labels sized by a per-label `symbolzoom` rank, and project labels that only appear from zoom 8, with dot opacity ramping from 0.1 to 0.9 as you zoom. Every Noise at Once instead uses colour as hidden extra dimensions, and the UCSD Map of Science uses a fixed base map whose positions never change.

### Cited Findings
**anvaka Map of GitHub (live; release of 10 May 2025)**
- 690K repositories in 1.5K clusters (the first release on 8 May 2023 had 400K in 1K). Similarity is Jaccard over stargazers, computed from about 500 million stars. Clusters are found with Leiden ("liked Leiden clustering the best"). Layout uses ngraph.forcelayout inside each cluster plus a separate global layout of clusters. The data is converted to GeoJSON, tiled with tippecanoe and rendered in MapLibre ("didn't want to reinvent the wheel"). Country names came from ChatGPT under a prompt asking for "1-3 words maximum" and avoiding words like "Hub" and "Nexus", with a retry at higher temperature when a name came out too similar to an earlier one. Users can right-click a label to edit it and send a PR. The author: "Most of the time I like data presented by this project better than visual design of the map" — [map-of-github README](https://github.com/anvaka/map-of-github)
- MapLibre style (from the source file `src/lib/createMap.js`) — [createMap.js](https://raw.githubusercontent.com/anvaka/map-of-github/main/src/lib/createMap.js)
  - Countries: a `fill` layer of polygons coloured per country through a `case` expression with theme colours (no fill-opacity set), plus a hidden `border-highlight` line (`#FFF`, width 4) shown on hover or selection.
  - Dots: `circle-opacity` interpolates from 0.1 at zoom 5 to 0.9 at zoom 15. `circle-stroke-opacity` goes from 0 at zoom 8 to 0.9 at zoom 15. `circle-radius` goes from size×0.1 at zoom 5 to size×1.5 at zoom 23.
  - Repo labels: shown only when zoom ≥ 8. Font Roboto Condensed Regular, `text-anchor: top`, `text-offset [0, 0.5]`, `text-max-width 10`. `text-size` goes from size/4 at zoom 8 to size+8 at zoom 10. `symbol-sort-key = -size`, so bigger repos win collisions. A halo colour and width come from the theme.
  - Country ("place") labels: Roboto Condensed **Bold**, `maxzoom 10` (they disappear once you are close). `text-size` uses cubic-bezier interpolation, from 15/13/12 px at zoom 1 to 22/19/17 px at zoom 9, stepped by a per-label `symbolzoom` rank. The filter `symbolzoom <= zoom + 4` reveals lower-rank country names progressively. Also `symbol-sort-key = symbolzoom`, `text-max-width 6`, `text-line-height 1.1`, `text-letter-spacing 0`.
  - Selected nodes: white text with a 2 px halo in the node's colour.
- How the borders themselves are generated is not documented in the README — [README](https://github.com/anvaka/map-of-github)

**anvaka Map of Reddit**
- Built from 176,178,986 comments (2020 to 2021) with Jaccard similarity on shared commenters. It is treated as graph clustering followed by layout, and the output is an SVG rendered by a custom WebGL renderer with a streaming SVG parser. The author warns that proximity within a country "shouldn't be treated as strong proof" of a relationship, since it can be a layout artifact. A "Show Related" panel gives first- and second-degree neighbours — [map-of-reddit README](https://github.com/anvaka/map-of-reddit)

**Every Noise at Once (Glenn McDonald; formerly Spotify, see Gaps)**
- Two acoustic dimensions drive the x and y axes. Colour maps three more, "red is energy, green is dynamic variation, and blue is instrumentalness", meant to "semi-subliminally surface" those dimensions "so that there's a little less visual flattening". Colour threads form visible bands across the map, for example a reddish band through garage punk blues and experimental rock — [furia.com, "Sounds in Color", 2014](https://furia.com/log/419)
- Before that change the map was "in shades of gray". Secondary descriptions give the layout as low energy at bottom left and high at top right, and mechanical at the top versus organic. The axis calculations were revised in 2013 — [PopMatters](https://popmatters.com/on-wandering-the-paths-of-a-spotify-analysts-mad-music-map-2495400875.html); [furia.com, Noise Adjustments 2013](https://furia.com/log/382) (search snippet only)

**UCSD Map of Science (Börner et al.)**
- The base map has 554 subdiscipline nodes grouped into 13 disciplines. Each discipline has its own colour and label, and circle area encodes record count. The 2012 update added 2005 to 2010 WoS and 2006 to 2008 Scopus data (about 25,000 source titles) and assigned all but five interdisciplinary journals to a single discipline — [Börner et al., PLOS ONE 2012](https://ideas.repec.org/a/plo/pone00/0039464.html); [CNS wiki legend PDF](https://wiki.cns.iu.edu/CISHELL/attachments/2197791/7831609.pdf) (search summaries)

**GMap / gvmap (Graphviz)**
- The pipeline embeds the graph (MDS, PCA and so on), clusters it, and draws countries whose outer boundaries follow the vertex sets and whose inner boundaries have "the twists of real maps". gvmap adds artificial points so a country boundary does not cut through a label's bounding box — [GMap, PacificVis 2010](https://ieeexplore.ieee.org/document/5429590); [gvmap man page](https://man.archlinux.org/man/gvmap.1.en) (search summary)

### Inferences
- The anvaka style is close to a ready-made template for Fovica's zoom tiers. Region names are bold, condensed and ranked, and they fade out past a "street" zoom. Item labels appear only past a threshold and are prioritised by size. Dots start nearly transparent (0.1) at overview and only gain strokes up close. Fovica could replace Roboto Condensed Bold with its serif italic for region names, but the ranking mechanics (`symbolzoom` and `zoom + 4`) carry over unchanged.
- With about 10 clusters, Fovica does not need anvaka's rank-based progressive reveal of country names. All 10 names fit at overview. The rank idea becomes useful for item and sub-cluster labels instead.
- The UCSD map shows the value of a **fixed base map**: positions stay stable across overlays, which matches Fovica's "deterministic home".
- McDonald's "less visual flattening" point argues for subtle per-cluster tint variation, but it conflicts with Fovica's single-accent rule. Tinting the warm ink slightly by cluster would be one compromise.

### Gaps
- Map of GitHub's border-generation method is not documented. Its MapLibre style shows only that polygons exist.
- Musicmap, Map of Mathematics (Dominic Walliman), WikiGalaxy and xkcd's "Map of Online Communities" were not researched.
- Every Noise at Once's current status (McDonald was laid off from Spotify in 2023 and the site was frozen or reduced afterwards, which is my recollection and is unverified here) could not be confirmed, because everynoise.com returned 403.

## 3. Image maps: keeping thumbnails legible at scale

### Takeaway
PixPlot handles tens of thousands of images by packing small fixed-size cells into GPU texture atlases in a custom WebGL viewer, with HDBSCAN "hotspots" for clusters. Google's t-SNE Map, which inspired PixPlot's optimisations, is a desktop-only 3D landscape of artworks.

### Cited Findings
- PixPlot targets "tens of thousands of images", with demos of 24,026 and 31,097 images. `--cell_size` sets each image's size in the atlas files, and smaller cells mean fewer textures and less GPU RAM, with a smaller cell size advised above 100,000 images. Layout is UMAP (with `--min_dist`, `--n_neighbors` and `--metric` flags; a `label` column turns on supervised UMAP) or t-SNE. Clusters come from HDBSCAN (falling back to KMeans) with a default `--min_cluster_size` of 20. Features come from Inception. The viewer is "custom WebGL" and credits Google Arts Experiments' t-SNE viewer for optimisation ideas. The repo has 843 commits and 31 open issues, with no explicit maintenance statement — [PixPlot repo](https://github.com/YaleDHLab/pix-plot)
- Google Arts & Culture t-SNE Map was made by Cyril Diagne, Nicolas Barradeau and Simon Doury (2018). It is a 3D landscape where similar artworks sit close together, uses image-only similarity, and is desktop only. Its sister experiment Free Fall uses WebGL with images "up to 1024px" — [Google Experiments: t-SNE Map](https://experiments.withgoogle.com/t-sne-map); [Google blog](https://blog.google/outreach-initiatives/arts-culture/experimenting-crossroads-machine-learning-and-arts/) (search summaries)

### Inferences
- At Fovica's scale (about 120 to a few thousand assets), atlas packing is unnecessary. The transferable idea is **a small fixed-size thumbnail at overview, swapping to full-resolution only for items above a screen-size threshold**. (PixPlot's own LOD behaviour was not confirmed from the README.)

### Gaps
- PixPlot's atlas dimensions and LOD swap rules, same.energy, the Cooper Hewitt and MoMA maps, and Infinite Drum Machine were not documented in sources I reached.

## 4. Cartographic labelling rules that transfer (Mapbox/MapLibre)

### Takeaway
MapLibre's documented defaults give a baseline: labels fade in and out over **300 ms** on collision changes, and collisions are global across sources. Placement is greedy in `symbol-sort-key` order (lower values first), so rank-ordered greedy placement with a fade is the industry pattern.

### Cited Findings
- `fadeDuration` defaults to **300 ms**. It sets the fade-in/out of labels on collision after initial load, applies to all symbol layers, and does not affect style transitions. `crossSourceCollisions` defaults to `true`. `maxZoom` defaults to 22 and `minZoom` to -2 — [MapLibre MapOptions](https://maplibre.org/maplibre-gl-js/docs/API/type-aliases/MapOptions/)
- Symbol-layer defaults: `symbol-placement "point"`, `symbol-spacing 250` px (line placement only), `symbol-sort-key` (lower values placed first), `symbol-z-order "auto"`, `text-size 16` px, `text-max-width 10` ems, `text-letter-spacing 0` ems, `text-radial-offset 0`. `text-variable-anchor` gives a list of anchor fallbacks to try — [MapLibre style spec: layers](https://maplibre.org/maplibre-style-spec/layers/)
- In practice anvaka sets `symbol-sort-key = -size` (big first) for items and the rank for places, and leaves `text-allow-overlap` at its default — [createMap.js](https://raw.githubusercontent.com/anvaka/map-of-github/main/src/lib/createMap.js)

### Inferences
- For Fovica's Canvas 2D renderer this means sorting labels by rank (cluster names first, then item labels by degree or size), placing them greedily against a list of occupied boxes, and fading a label's alpha over about 300 ms when it wins or loses a slot rather than popping it. Hysteresis (a slightly larger box when removing than when adding) would stop flicker during zoom (not documented by MapLibre; standard practice).

### Gaps
- Defaults for `text-halo-width`/`blur`, `text-allow-overlap`, `text-padding` and `text-optional` fell in the truncated part of the spec page. (My recollection is that `text-padding` defaults to 2 px, halo width and blur to 0, and `allow-overlap` to false, but these were not verified in this session.)
- Classic cartographic guidance on spacing out area names (Imhof and similar) was not fetched.

## 5. What creators and critics say makes these maps work or fail

### Takeaway
The creators' own caveats are about meaning, not looks. Proximity can be a layout artifact (anvaka), and the data often outshines the styling (anvaka). Colour should add dimensions without "flattening" the map (McDonald).

### Cited Findings
- "Most of the time I like data presented by this project better than visual design of the map". The author is "still looking for the style that matches the data" — [map-of-github README](https://github.com/anvaka/map-of-github)
- Proximity within a country "shouldn't be treated as strong proof" of a relationship, since it may be an artifact of clustering and layout. A giant cluster of very popular subreddits formed, and a "Show Related" view was added to compensate — [map-of-reddit README](https://github.com/anvaka/map-of-reddit)
- Human-editable labels (right-click to edit and PR on GitHub, an editable SVG on Reddit, editor relabelling in Nomic) appear in all three products — [map-of-github](https://github.com/anvaka/map-of-github); [map-of-reddit](https://github.com/anvaka/map-of-reddit); [Nomic topics](https://docs.nomic.ai/atlas/data-maps/topic-modeling)
- Colour is used to "semi-subliminally surface" hidden dimensions so there is "less visual flattening", with combined effects "kind of hard to parse" — [furia.com 419](https://furia.com/log/419)

### Inferences
- Every major map product lets users rename regions. Generated names (from an LLM or keywords) are treated as drafts. Fovica's 10 named clusters should be renameable.
- Since proximity can mislead, an explicit relationship channel (Fovica's cyan edges on selection) does what anvaka's "Show Related" does.

### Gaps
- No critical design reviews (for example on Observable, or in conference talks) were found within budget.
