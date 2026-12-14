# Fovica redesign proposal: "Night atlas"

**Status:** historical proposal (2026-11-17). It still describes the visual
direction, but the implementation has moved on: the app now has Library and
Clusters takeover pages, 3D depth, and a different field record. For the
verified state and the current slice plan, read
[current-state.md](current-state.md).

## Implementation status (2026-11-17)

Phases 0–4 are built; phase 5 (bundling and stability) is partly built, since bundling is in but cross-query position stability is not.

**Edges and nodes** (`app/src/map/edgeRouting.ts`):
- **Scope:**
  - At overview zoom, each cluster shows only its backbone (a minimum spanning tree weighted by on-screen length).
  - Edges between two clusters merge into one bundle per cluster pair.
  - At reading zoom, the backbone stays. Cross-cluster links appear only for the selected, hovered or lit nodes.
- **Routing:** every edge picks its bend from 7 candidates. Each is scored by unrelated nodes crossed (×10), then crossings with edges already routed (×3), then the bend itself.
- **Clearance:** endpoints stop 4–6px short of each node, and every node draws a background-coloured halo. Once nodes become tiles, a screen-space spacing pass stops them overlapping at any zoom.
- **Measured** in headless Edge at 1440×900 against all 235 edges drawn straight. `window.__fovicaReadability()` reports this in dev builds.

  | Zoom | Edges shown | Crossings | Through unrelated nodes |
  |---|---|---|---|
  | Overview | 110 | 535 → 37 | 14 → 1 |
  | Reading | 22 | → 5 | 20 → 3 |
  | Closer | 10 | → 2 | 2 → 0 |

  Zoom frames stay at about 17ms (p95 17ms).

**Truth:** `ClusterResult.memberIds` drives both the lit set and the inspector count. Cluster labels show each cluster's own share ("2 of 13").

**Chrome:** "Narrow" popover instead of the chip strip; no eyebrows, stat grid, numbering or route ledes; footnoted cluster card; ink-on-paper primary buttons; rem type with an 11px floor; dark `--ink-3` at 5.56:1; theme set before first paint.

**Not done yet:**
- Stable positions across queries.
- Light theme not re-checked.
- Not run inside the Tauri shell.

## 1. Diagnosis in one paragraph

Fovica has two personalities. The **chrome** (Newsreader headlines that end in a full stop, warm ink-and-paper darks, honest copy) is editorial and already above template level. The **field**, the product's hero, reads as generic graph tooling:
- At the default zoom it's dots coloured by a facet nobody can see.
- Labels are 10px uppercase mono, floating between clusters.
- There's no imagery until you zoom in.
- Counts in the inspector disagree with what lights up.

Meanwhile the chrome over-explains itself: mono eyebrows on every block, a 2×2 stat grid, 01–06 numbering, coloured left-border callouts, nine rainbow facet badges. The redesign makes the field the most designed thing on screen and turns the chrome down to marginalia.

## 2. Direction

**A star atlas plate, printed on dark paper.** The field is the plate: warm ink dots and thumbnails, cluster names set *inside* their regions in Newsreader italic. One luminous **signal** colour carries every relationship (edges, query hulls, selection). Everything else is the margin: small, quiet, set in Geist with mono only for numbers.

This also settles the open neon question from the audit. You asked for strong, neon edges, and frontend-design warned that rainbow neon fights the ink-on-paper spec. The answer is **one** neon, not nine. Cyan signal (`#00d4ff`, 10.9:1 on the field) becomes the only cool, saturated colour in the app, so it always means "these are connected". Facet colours retreat to small swatches in filters and the inspector.

### Principles
1. **The field is the interface.** Anything that can be said on the map is said on the map (cluster name, count, strength), not in a side list.
2. **One colour means one thing.**
   - Signal cyan means relation.
   - Terracotta (`--accent-2`, the wordmark dot) means attention: thin evidence, needs review.
   - Warm inks mean content.
   - No other hues carry meaning without a word next to them.
3. **The answer is a shape, not a panel.** A query result is a lit region on the field. The inspector annotates it, and the two always show the same count.
4. **Type that scales and reads.** A 12px floor, rem-based so the OS text-size setting works. Mono only for figures and keys.
5. **Same place, every time.** Clusters keep their positions between queries (mental-map stability). The field is a place you learn.

## 3. Surface by surface

### Shell and top bar
- One 56px bar: wordmark on the left, the question box centred and wider (it is the main control), nav on the right as icon + sentence-case label with an 8px gap (today they collide). Remove the "A FIELD OF REFERENCES · 120 REFS" sub-line; the count moves to the field's corner.
- The facet chip row stops being a permanent 9-chip strip that overflows by 650px. It becomes a single **"Narrow ▾"** button that opens a popover (native `popover` + CSS anchor positioning, both available in WebView2) holding all facets. Active filters appear as removable tokens inside the question box, so the query and the filters read as one sentence: *wide font · Hue: red*.
- Remove the nine coloured letter badges (FM, CP, TC…). A facet is named in words; colour is optional decoration.

### The field (map)
Three zoom bands with one rule: **every band shows names, and higher bands add pixels.**

| Band | What renders | Change from today |
|---|---|---|
| Overview (<0.4) | Warm-ink dots, signal-cyan likeness edges at a readable floor, cluster names in **Newsreader italic 16–20px set at the cluster centroid**, small mono count beneath. 1–2 representative thumbnails pinned per cluster. | Today: rainbow dots, floating mono labels, no imagery. |
| Reading (0.4–1.2) | Thumbnails as small squares with captions, edges bundled within clusters (slice 5), labels collision-free (slice 3). | Captions currently overlap; edges are a hairball. |
| Detail (>1.2) | Larger square cards, trait edges labelled with the shared trait on hover. | Mostly as specified. |

- **Cluster identity comes from position and name, not hue.** Dots take a warm ink at three lightness steps by *degree* (hubs brightest), which also covers the "more edges in the middle" request without a colour key. Keep a faint hull per cluster at overview so a cluster reads as a territory.
- **Query = illumination.** Matched references glow in signal cyan and everything else drops to 25%. The hull draws around exactly the references the inspector counts; one result object feeds both (fixes audit C5). The runner-up gets a dashed hull in the same colour at half strength, so "why it lost" is visible on the plate.
- A subtle paper-grain or fine dot-grid ground at overview, fading as you zoom in, gives the plate texture without noise.
- Visible focus ring on the canvas (2px `--focus` inset), and the keyboard-selected node gets the same signal ring as a clicked one.

### Inspector: the annotation column
- A single header. Today "FIELD NOTES · ALL REFERENCES" appears twice.
- **Home state** stops being a dashboard: no 2×2 stat grid. One Newsreader sentence carries the numbers inline (*"120 references in 10 groups, from 12 origins."*), then the group list without 01–06 numbering. Groups are names plus counts, and hovering one lights its region on the field.
- **Cluster card as an annotated plate:**
  - Title in Newsreader.
  - The grade is one italic word plus a thin strength rule (0–1) that looks the same for every grade, so **Strong** no longer whispers while **Thin** shouts in salmon.
  - Thin or empty evidence is said in words, in terracotta *text* at the top, not as a filled slab.
  - Evidence lines become footnotes keyed to receipt thumbnails (¹ ² ³), with each receipt used once.
  - Runner-up and near-misses sit under a hairline rule as a quiet "Also close" block.
- Text in the column runs 14–16px. Metadata is 12px `--ink-2`, never `--ink-3` below 14px.

### Secondary screens (Inbox, Review, Settings)
These are the strongest pages today. Keep the Newsreader page headlines ("Keep what holds."), and:
- Drop the mono eyebrow above each headline; the nav already says where you are.
- Review rows:
  - The confidence bar gets a visible scale.
  - "Proposed None" becomes "No label proposed".
  - Accept and reject are real 32px buttons with text on hover or focus.
  - The primary "Accept all above 0.8" becomes ink-on-paper (light fill, dark text) instead of pastel blue.
- Settings: native selects are styled to the tokens; section headings are Newsreader 20px instead of mono caps.

## 4. System changes (tokens)

| Token | Today | Proposed | Why |
|---|---|---|---|
| `--ink-3` (dark) | `#6b665e` (3.39:1) | `#8f897f` (5.56:1 bg, 4.68:1 surface-2) | Meet 4.5:1 for small text |
| `--line` (dark) | `#2e2a24` (1.35:1) | Keep for dividers; add `--line-control: #5a5348` for input/button edges | Controls need a visible boundary |
| `--signal` | (n/a) | `#00d4ff` (= today's `--edge-likeness`) | One neon, one meaning |
| `--text-*` | px, 7–28px in use | rem scale 0.75 / 0.875 / 1 / 1.25 / 1.75 / 2.5rem; floor 0.75rem | Scales with OS text size; ends 8–10px text |
| `--facet-*` | 9 saturated hues, used as identity | Swatch-only, in filters and inspector | Colour stops competing with signal |
| Mono usage | eyebrows, nav, labels, buttons | figures, counts, keyboard keys only | Removes the AI-template tell |

Also:
- Apply `data-theme` before first paint with an inline script in `index.html` that reads the same settings key. This removes the light flash.
- Add a `@media (forced-colors: active)` block for Windows High Contrast.
- Replace the global 0.01ms reduced-motion kill with authored alternatives: crossfades instead of tweens.

## 5. Phasing

It's built on the existing readability slices so nothing is thrown away.

| Phase | Scope | Existing slice | Effort |
|---|---|---|---|
| **0 (done)** | Edge palette wired to tokens, dark facet set live, zoomed-out edge floor; Geist Sans loads; Lenis wheel hijack removed | slice 2 follow-up | ✓ |
| **1: Truth and legibility** | One result object for hull + inspector counts; `--ink-3`/rem type scale; canvas focus ring; theme before paint; dedupe inspector header | (new) | S |
| **2: The plate** | Cluster names at centroids in Newsreader italic, collision-free; degree-based ink dots; signal-only edges; 1–2 pinned thumbnails per cluster at overview | slice 3 labels + slice 4 visibility | M |
| **3: Answer as shape** | Query illumination, runner-up dashed hull, footnoted cluster card, grade rule | (new) | M |
| **4: Calm chrome** | "Narrow ▾" popover with filters as tokens in the question box; remove eyebrows, stat grid, numbering, badges; nav spacing | (new) | M |
| **5: Bundling and stability** | Intra-cluster edge bundling; stable positions across queries | slices 5 + 6 | L |

Each phase ends with the same headless-Edge screenshot set as the audit and a re-score. The target is ≥7 after phase 2 and ≥8 after phase 4.

## 6. Decisions I'd like you to confirm

1. **One neon (signal cyan) instead of facet-coloured neon edges.** Trait edges would then differ by dash and on-hover label, not by hue. *(Recommended.)*
2. **Facet chip strip becomes a "Narrow" popover** with active filters shown inside the question box. *(Recommended.)*
3. **Overview shows 1–2 thumbnails per cluster** even before zoom. This partly changes your earlier "dots when fully zoomed out" rule: dots stay, plus a couple of pinned images per cluster.
