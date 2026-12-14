# Fovica UI audit — Impeccable lens

⚠️ DEGRADED: single-context (sub-agents prohibited by the caller; `impeccable` launcher and detector deliberately not run for security, so Assessment B is replaced by a manual code scan of `app/src/**/*.css|tsx`, and Assessment A was finished before that scan started).
Mode: **Operate** (map + chrome), with **Read** qualities expected in the inspector column. No PRODUCT.md / DESIGN.md exist; `docs/components/00-design-language.md` + `app/src/styles/tokens.css` stand in as the brief.

## 1. One-paragraph verdict

The shell has a real point of view: warm near-black ground, a Newsreader wordmark and headings, Geist for UI, a quiet dotted field with a soft vignette, and an inspector that tries to give an honest answer instead of a bag of results. That is well above a generic dashboard. But the Operate surface is not yet trustworthy for a category-fluent designer. Three things break it. (1) **The map's color does not mean what its labels say**: nodes are colored by *dominant facet*, labels name *groups*, and there is no legend, so ten group names share about six hues and labels float between clusters. (2) **The last owner request is not visible**: the neon edge palette exists only as an unused `DEFAULT_PALETTE`. The live map reads `--ink-3` (#6b665e), so edges render as faint grey hairlines in every screenshot. (3) **The chrome is built from 8–10px uppercase tracked Geist Mono in `--ink-3`**, used as kickers, labels, nav and counts. That fails AA contrast (3.1–3.4:1), does not scale with root font size (dark-13 is identical to dark-01), and buries the editorial voice under a mono "technical costume". The inspector also says things that contradict the map (5 refs vs a 13-node hull, "0 references" above four thumbnails, "Formats 4" vs 12 format values). Overall it is elegant at a glance and confusing on the second read.

## 2. Scorecard

| Area | Score | Reason |
|---|---|---|
| Visual identity | 7 | Warm ink-on-paper dark, serif wordmark with terracotta dot, calm field: authored, not templated. It is diluted by mono-label overuse and rainbow facet badges. |
| Typography | 5 | Newsreader/Geist pairing works. But 102 declarations sit at 8–10px, 65 are uppercase, and everything is px, so text doesn't follow root size. Mono is used as a costume for labels, nav and eyebrows. |
| Color & contrast | 4 | `--ink-3` text is 3.39:1 on bg and 2.85:1 on surface-2. Facet purple is 2.52:1 as a non-text mark. A salmon slab is the loudest thing on screen for a *thin* result. Edge color is grey, not the neon that was asked for. |
| Layout & hierarchy | 6 | The map + 380px inspector split is right. The home inspector is a stack of kicker, hero-metric grid and numbered list. Chip row clips at 1440 and 1024 with no overflow cue. |
| Map legibility | 4 | Color ≠ group with no legend. Labels sit at bbox-top centers between clusters. Grey 1px edges vanish. No visible focus ring on the canvas. |
| Inspector/cluster card | 5 | The honest-grade concept is excellent. The execution has duplicated grade statements, counts that contradict the map, the same receipt repeated twice, and a "trails at 0.00" runner-up. |
| Secondary screens | 6 | Inbox and Settings are tidy and specific ("Local by default."). Review shows "Proposed None". Eyebrow kickers sit on every page. |
| Interaction states & feedback | 6 | Hover, aria-current and live regions exist. Clicking empty map gives no feedback (dark-06). The nav icon is jammed against its label. Confidence bars have no scale. |
| Accessibility | 4 | Good ARIA and live-region work. Fails on small low-contrast text, missing canvas focus ring, the global 0.01ms motion kill, and px-only type. |
| Motion | 6 | Tokens are sensible (150/300/200ms, expo-out). Reduced motion is a blanket kill rather than an authored alternative. Map settle could not be verified from stills. |
| CSS/code craft | 5 | Tokens are mostly honored (14 stray hex). Amber tokens are re-declared per component. The neon palette is dead code. Five colored `border-left` callouts. 117 px font sizes bypass `--text-*`. |
| Consistency with own spec | 4 | The spec says light is default (code defaults to dark), facet table uses v1 names (code uses v2), 11px floor (code goes to 8px), 44px targets (nav is ~32px tall), "every color meaning has a redundant encoding" (map nodes have none). |

## 3. Findings

| ID | Sev | Area | Finding | Evidence | Recommended fix |
|---|---|---|---|---|---|
| F1 | P1 | Map | The neon edge palette never renders. `MapCanvas` passes its token palette and `drawEdges` uses `palette.ink3`/`palette.facets`. The neon `DEFAULT_PALETTE` is a fallback that is never hit, so likeness edges are #6b665e grey at α≈0.3–0.85 × 0.22 when zoomed out. The owner's last two asks are not visible. | `app/src/map/EdgeRenderer.ts:36-55, 202-206, 222-224`; `app/src/map/MapCanvas.tsx:249-279, 1348-1366`; all dark-0x shots (grey hairlines) | Add `--edge-likeness` / `--edge-trait-*` tokens for dark (neon-leaning, ≥3:1 vs `--bg`) and read them in `readPalette`. Delete the dead neon default. Raise the zoomed-out multiplier floor (0.22 is what makes "higher minimum" moot). |
| F2 | P1 | Map | Node color encodes *dominant facet* (`facetColor → dominantFacet`) while labels name *groups*. With no legend, 10 groups share ~6 hues (purple appears in Slab & packaging and Wide grotesque; orange in Didone and Soft digital). This violates the spec's "no color-only encoding". | `MapCanvas.tsx:296-297, 794`; dark-01, dark-09-1920 | Pick one meaning. Either color by group (and drop facet hue on dots), or keep facet hue and add a persistent compact legend tied to the chip row. Don't do both silently. |
| F3 | P1 | Map | Region labels are placed at `group.minY-15`, centered on the group bbox. Bboxes interleave, so labels sit between clusters and over other groups' nodes ("DIDONE EDITORIAL" inside the Website heroes hull, dark-05; "WIDE GROTESQUE" over purple edges, dark-01). | `MapCanvas.tsx:651-660`; dark-01, dark-05 | Anchor to the group centroid or densest node, with a leader to the hull. Tint the label with the group's color chip. Slice 3 (labels) should own this. |
| F4 | P1 | Accessibility/Type | Pervasive 8–10px uppercase Geist Mono in `--ink-3` (#6b665e = 3.39:1 on bg, 3.11 on surface, 2.85 on surface-2). It is used for primary nav, brand sub-line, kickers, stat labels, counts and filter counts. This fails WCAG 1.4.3, and spec §2 sets 11px as the minimum. | `styles/app.css:103-110, 133-145`; 102 sub-11px declarations across 10 CSS files (AssetDetail 23, ClusterCard 21, InspectorColumn 16, Settings 14); dark-01 nav "MAP INBOX REVIEW SETTINGS" | Floor UI text at 11–12px. Lift dark `--ink-3` to ≥4.5:1 (the existing high-contrast value #9e988e is 6.74:1, so something like #8f897f works). Reserve mono for numbers and measurements, and put nav in Geist sentence case. |
| F5 | P1 | Inspector | Cluster numbers contradict the map. "wide font" says 5 references while the highlighted hull shows 13 green nodes (Wide grotesque), and the runner-up named is Website heroes. "glitch" says 2 refs, but the Dither hull highlights 12 nodes and the banner says "3 sources behind 2 references" next to "2 independent origins". "brutalist web" says "0 references · 0 independent origins" above four thumbnails and two receipts. | dark-02, dark-03, dark-05 | Map highlight must equal the cluster's member set (highlight members, not the containing group hull). Derive every count from one source. When the count is 0, label the thumbnails "nearest, not a match", as dark-04 already does. |
| F6 | P1 | Accessibility | The map canvas is `role="application"` with `tabIndex=0`, but has `outline:none` on `:focus` and no replacement ring. Keyboard users can't see that the map has focus; only the HUD opacity changes. | `map/MapCanvas.css:12-24, 50-53`; `MapCanvas.tsx:2444-2455` | Add a `:focus-visible` inset ring on `.map-root` (2px `--focus`, as spec §5 requires), plus a visible keyboard cursor node. |
| F7 | P2 | Typography/Responsive | All type is in px (117 `font-size: Npx`, tokens `--text-*` in px), so a 200% root font size changes nothing. dark-13 is pixel-identical to dark-01. | `styles/tokens.css:41-47`; dark-13-zoom-text vs dark-01-home | Convert the `--text-*` scale to rem and replace hard px in component CSS with tokens. |
| F8 | P2 | Copy/Consistency | "Formats 4" counts `asset.kind` (image/pdf/web/font), but the "Format" facet chip lists 12 values (10 non-zero). The same word has two meanings on one screen. | `inspector/InspectorColumn.tsx:292, 410-414`; dark-01 vs dark-08 | Rename the stat to "File types" or count Format facet values. |
| F9 | P2 | Craft-floor ban | Eyebrow/kicker above every heading: "FIELD NOTES · ALL REFERENCES" appears twice in a row (header bar + above "Read the field."), plus "CAPTURE", "REVIEW", "SETTINGS", "INBOX", "SETTINGS / 01", "TYPE STYLE / EXTENDED". | `InspectorColumn.tsx:275, 596`; dark-01, dark-07-*; `.inspector-eyebrow` in 6 rules | Delete them. The Newsreader headings carry the page, and the inspector header already states mode. Keep facet breadcrumbs only where they're interactive filters. |
| F10 | P2 | Inspector layout | The home inspector is the hero-metric template (4-cell stat grid 120/12/4/10) followed by a numbered list (01–06) whose numbers carry no information. | dark-01; `InspectorColumn.tsx:269-300` | Replace with one sentence ("120 references from 12 origins, in 10 groups") and an unnumbered group list whose rows carry the group's map color swatch. That also helps fix F2. |
| F11 | P2 | Color hierarchy | The *thin* state is a full-bleed `--accent-2` salmon slab, the most saturated element in the app. "Thin evidence" is then repeated in the grade row. The *nothing yet* callout uses a 3px colored `border-left` (craft-floor ban) and repeats "Nothing yet" twice. | `cluster/ClusterCard.css:50-66, 520-527`; dark-03, dark-04 | Make weaker evidence quieter, not louder: put the tone in the grade glyph and a 1px rule. Say the grade once. Drop side-stripe borders (also at `app.css:332`, `MapCanvas.css:124`, `Settings.css:323`, `AssetDetail.css:634/653`). |
| F12 | P2 | Receipts | The same receipt repeats as evidence for different claims: "Quantise test 06" for both 01 and 02 (dark-03), "Dithered field 11" for both 01 and 02 (dark-05). "The runner-up, Halftone press, trails at 0.00" is not a runner-up. | dark-03, dark-05 | Dedupe receipts per card. Hide the runner-up row below a threshold, or phrase it as "no runner-up". |
| F13 | P2 | Nav | The nav button is not flex, so the 14px icon touches the label and sits above its baseline ("□MAP"). Targets are ~32px tall against the spec's 44px. | `styles/app.css:133-145`; `App.tsx:148-155`; dark-01 top-right | `display:inline-flex; align-items:center; gap:6px; min-height:36–44px`. Use sentence case in Geist. |
| F14 | P2 | Layout | The facet chip row clips mid-chip at 1440 ("Colour treatment" cut) and at 1024 ("Type styl"), with no fade or scroll affordance. Image kind/Technique/Style are undiscoverable. Chip counts (Hue 167, Technique 184 out of 120 refs) read as errors. | dark-01, dark-10-1024; `filters/FilterChips.css` | Add an edge fade and an overflow "+3" menu. Show the count of values in use, or drop the count. |
| F15 | P2 | Layout @1024 | The brand sub-line is clipped under the search field ("120 RE"). | dark-10-1024; `styles/app.css:103-110, 433-439` | Hide the sub-line under ~1180px, or move the ref count into the inspector. |
| F16 | P2 | Review copy | "Proposed None" for items with no concept, shown with a full confidence bar. | dark-07-review; `review/ReviewQueue.tsx:265` | Render "No concept proposed" and suppress the bar, or filter these items out of the batch-accept count. |
| F17 | P2 | Feedback | Clicking the map (dark-06) produces no visible change: no selection ring, no inspector change, no "nothing here" cue. | dark-06-click-map vs dark-01 | On an empty-space click, give a brief deselect cue. On a node click, show a selection ring and open the inspector record. Re-verify. |
| F18 | P3 | Motion/A11y | The reduced-motion rule is a global `0.01ms !important` kill, which the audit rubric flags. The spec asks for an instant layout plus a 200ms crossfade. | `styles/tokens.css:106-115` | Replace with per-component reduced variants that keep opacity crossfades for state changes. |
| F19 | P3 | Tokens | Amber status tokens are re-declared locally in two component files. Light `--surface: #ffffff` breaks spec "no pure white". Facet tokens are defined only for light (no dark-tuned facet set; purple 2.52:1 on dark bg). | `inspector/InspectorColumn.css:4-32`; `cluster/ClusterCard.css:4-23`; `tokens.css:10, 26-34` | Move status and dark facet tokens into `tokens.css`. Lighten facet hues for dark to ≥3:1. |
| F20 | P3 | Spec drift | The spec says light mode is default (code defaults dark: `state/MapState.tsx:36`). Its facet table uses v1 names (Typography/TY…) while code uses v2 (Format/FM…). Display guidance names Cabinet Grotesk. | `docs/components/00-design-language.md` §1–2 | Update the spec: dark default, v2 facet table, Newsreader display. The spec is the multi-agent contract, so drift propagates. |

## 4. What's working

- **A real visual world.** The warm near-black (#0f0e0c, not pure black), Newsreader wordmark with a terracotta full stop, and a soft radial vignette on the field make it feel like a printed field, not a SaaS dashboard (dark-01, dark-09).
- **Honest grading as a product idea.** Strong / thin / conjunction / nothing-yet get distinct, plain-language explanations. The nothing-yet state teaches the next action with nearest facet values and a "Capture a reference" CTA (dark-04): an empty state that teaches, as the Operate guidance asks.
- **Secondary-screen copy is specific and trustworthy.** "Local by default." and "No account. No cloud." (dark-07-settings), and "Rejected associations never come back" (dark-07-review) are product truth, not filler.
- **Accessibility scaffolding exists.** `role="application"` with instructions, two polite live regions on the map, aria-labels on HUD controls, `aria-current` nav, a high-contrast token set, and keyboard hints on Review (`A`/`R`/`E`/`Enter`).
- **Cluster hull on query** (dark-02, dark-03) is a clear, quiet "here it is" moment. It just needs to outline the actual members (F5).

## 5. Lens-specific notes

**Craft-floor bans and refusals that fired.** These are the Impeccable rules other lenses are unlikely to name:
- *Kicker/eyebrow above a heading*: a hard ban that "no brief earns back". It appears on every screen (F9).
- *Colored `border-left` > 1px on callouts/list items*: 7 instances (F11).
- *Hero-metric template* (big number + small label grid) in the home inspector (F10).
- *Section numbers that carry no information* (01–06 group list, "SETTINGS / 01") (F10).
- *Monospace as a costume* for labels and nav rather than for data/measurement (F4). Mono is legitimate for the counts and the 0.86 scores, nowhere else.
- *Heavy, full-saturation color on a non-primary state* (Operate constraint), in the thin banner (F11).
- *Browser surfaces*: no `::selection` or `caret-color` theming anywhere. Scrollbars are themed only in the inspector and filter popover. On a dark app the default blue selection highlight will look unbuilt.
- *Product slop test*: a category-fluent designer pauses at the subtly-off nav (icon glued to text), the clipped chip row, and counts above 120. These are small, but they erode trust in the numbers, and trust is the inspector's whole pitch.

**Design-specificity verdict.** Authored, not category-interchangeable. The serif-plus-field language could not be dropped onto a generic analytics tool unchanged. The risk is a drift toward a "terminal chic" Geist Mono uppercase layer that *is* category-interchangeable (every 2024–26 dev tool). Cutting it would make Newsreader + Geist carry the brand, which is what the owner's "simple and sleek, editorial" asks for.

**Not verified.** The zoomed-in thumbnail-card state, map settle motion, hover tooltips, and Asset detail were not captured. The detector was not run (see banner).

### Impeccable rubric scores

**Critique: Nielsen heuristics (Assessment A)**

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Query → hull + card is clear. Empty-map click gives no feedback (dark-06). |
| 2 | Match system / real world | 2 | "Field notes", "anchors", "receipts", "rs 3", and unscaled 0.86/0.51 scores need translation. "Proposed None". |
| 3 | User control & freedom | 3 | Search clear, inspector close, Esc and Fit all present. |
| 4 | Consistency & standards | 2 | Counts disagree between map, card and chips. "Formats" means two things. Color means facet, labels mean group. |
| 5 | Error prevention | 2 | "Accept all above 0.8" includes "Proposed None" items. No visible undo in Review. |
| 6 | Recognition over recall | 2 | No color legend. Two-letter facet badges. Hidden facets past the chip overflow. |
| 7 | Flexibility & efficiency | 3 | `/` search, arrow-key map, A/R/E review keys, batch accept/reject. |
| 8 | Aesthetic & minimalist | 2 | Calm map, but the inspector is layered with kickers, duplicated headers and duplicated grade lines. |
| 9 | Error recovery | 3 | Nothing-yet offers nearest values and a capture CTA. Failed capture names its cause ("Unsupported colour profile"). |
| 10 | Help & documentation | 2 | Inline hints on the home inspector and review shortcuts. Nothing for the map's encodings. |
| **Total** | | **24/40** | **Acceptable** (significant improvements needed) |

**Cognitive load:** 3 of 8 checklist items fail (visual hierarchy in the inspector, minimal choices in the 9-facet chip row + 4 nav + search, working memory because color meaning must be remembered without a legend). That is **moderate**.

**Personas.**
- *Alex (power user)*: likes the shortcuts. Is blocked by hidden facets beyond the clipped chip row. Distrusts batch-accept after seeing "Proposed None".
- *Sam (a11y)*: can't see map focus. Nav and labels at 10px fall to 3.4:1 or lower. 200% root text has no effect.
- *Project persona "Mara", a visual designer asking the field*: reads "5 references" and sees 13 lit nodes, reads "0 references" over four thumbnails, and stops trusting the honest-grade promise.

**Audit health score**

| # | Dimension | Score | Key finding |
|---|---|---|---|
| 1 | Accessibility | 2 | Sub-11px `--ink-3` text below AA. No map focus ring. px-only type. |
| 2 | Performance | 3 | Edge budgets (120/24/6) and Canvas 2D are sensible. Not profiled. |
| 3 | Theming | 3 | Strong token use. Local amber tokens, no dark facet set, dead edge palette. |
| 4 | Responsive (desktop ≥1024) | 2 | Brand clip and chip clip at 1024. Text doesn't scale. |
| 5 | Implementation integrity | 2 | Dead neon palette, count contradictions, repeated kicker/side-stripe patterns. |
| **Total** | | **12/20** | **Acceptable** |
