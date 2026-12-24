# Fovica — Design

One world: near-black, warm white, and a single bluish purple. The graph is the product; chrome is marginalia. Text shrinks to labels, counts, and one confidence sentence.

Supersedes every earlier visual direction. This is the only design system in the app.

---

## 1. Color

| Role | Dark (default) | Light |
|---|---|---|
| Canvas | `#070708` | `#F3F2F0` |
| Surface | `#0C0C0E` | `#FFFFFF` |
| Raised | `#141417` | `#E9E7E3` |
| Ink | `#F2F1F4` | `#101014` |
| Ink 2 | `#A6A4AE` | `#4B4A52` |
| Ink 3 | `#6E6C78` | `#77757F` |
| Hairline | `rgba(255,255,255,.10)` | `rgba(0,0,0,.10)` |
| Signal | `#7C5CFF` | `#5B3DF5` |
| Signal hi | `#A78BFA` | `#7C5CFF` |
| Signal soft | `rgba(124,92,255,.14)` | `rgba(91,61,245,.10)` |

- **Purple means exactly one thing:** this reference, edge, or group is the answer, is selected, or is related to the answer. Everything else is greyscale.
- No facet colors in chrome. Facets are words.
- No second hue. No gradients except a single faint radial vignette on the map.
- Glow is the only softness, and only on lit graph elements.

### Radii and depth

- `2px` for tiles, inputs, and small controls.
- `9999px` for pills only (search, import, compare, zoom).
- No card shadows. A 1px hairline is the only separator.

---

## 2. Type

| Face | Role | Package |
|---|---|---|
| **Sora** | wordmark, group names, figures, scores | `@fontsource/sora` 400/500/600 |
| **Noto Sans** | UI, body, labels, metadata | `@fontsource/noto-sans` 400/500/600/700 |

- Geist and Newsreader are removed.
- Sizes: 11px metadata, 12px nav, 13px wordmark (0.22em tracking), 13px body, 15px group name, 24–32px single figures.
- Sentence case everywhere. No uppercase eyebrows, kickers, section numbers, or descriptive ledes.
- Numerals in counts and scores use Sora with tabular figures.
- Line length: panel copy caps at 48 characters per line.

### Copy rules

- Labels, counts, one confidence sentence. Nothing else.
- Empty states say what to do in one line.
- Edge explanations name the actual shared traits.
- Never apologize, never pad. “Thin evidence — closest group” is a complete state.

---

## 3. Shell

- 56px top bar, transparent over the map, hairline only at 8%.
- Left: `FOVICA` in Sora, 13px, 0.22em tracking, no ornament.
- Center: search pill, raised fill, purple focus ring, placeholder `Ask the field`.
- Right: `Map / Inbox / Review` at 12px; `Import` as a white pill; theme toggle as a 16px icon.
- No breadcrumbs, no route subtitles, no counts in nav except a tiny numeral where a queue exists.
- Secondary routes use one short title and content. No hero block.

---

## 4. Workspace

`1fr / 440px`, borderless, separated by a 1px hairline.

- Left: the map canvas, full bleed.
- Right: the evidence panel, same canvas color, no fill, no border radius.
- Below 1100px the panel collapses to a 56px rail of group dots. Desktop is the target; no mobile sheet.

---

## 5. Map

Canvas 2.5D. Depth is deterministic per asset; no three.js.

- **Projection:** one `project(point, camera, size, depth)` used by nodes, edges, hulls, labels, minimap, and hit-testing. Applied once, before routing.
- **Depth:** per-asset from seed + group band. Scale `0.84 + depth * 0.16`. Draw back to front.
- **Approve motion:** the picture slides 40px in the direction of travel with a cross-fade (300ms in, 200ms out); the tag side follows by 12px and the buttons stay put. Input never waits. Reduced motion keeps only the fade.
- **Motion:** pointer parallax ±18px, ambient sine drift ±2.5px, camera ease on query, staggered edge draw-in, selected-node pulse. Ambient RAF stops on interaction, when hidden, and under reduced motion.
- **Unlit:** greyscale dots, 1px hairlines at 10–18% white.
- **Lit:** purple dots with glow, purple edges, everything else desaturated.
- **Labels:** hover and selection only. No permanent label layer.
- **Thumbnails:** square, 2px radius, no border, only past the legibility zoom.
- **Background:** flat canvas plus a faint radial vignette. No dotted grid, no tinted regions.
- **HUD:** two pills bottom-left, `− 100% +` and `Fit`. Minimap hidden until hover.

### Edge semantics

- **Likeness / trait** edges: hairline, purple when lit.
- **Grouping fallback** edges (facet neighbors on ingested libraries): same hairline, dimmer, explain as “grouped by shared traits.”
- Edge budget stays zoom-aware. Never draw the hairball.

---

## 6. Evidence panel

- **Answer header:** purple dot + group name (Sora 15px) + count; `Compare with` pill on the right.
- **Masonry:** 4 CSS columns, 8px gutters, true aspect ratio from `width`/`height` (4:5 fallback), 2px radius, no captions, label on hover, click opens detail.
- **Confidence:** one sentence in ink 2.
- **Runner-up:** one row, dot + name + score.
- **Near misses:** one collapsed line.
- **Thin evidence:** one line at the top of the panel plus the nearest facet values as plain chips.
- **Idle:** group rows (dot + name + count) above the largest group’s masonry. Never empty.
- **Selected asset:** label, kind, facets as text rows, sources, actions. No cards.

---

## 7. Other routes

- **Inbox:** hairline dropzone, URL row, capture rows with thumbnail + status dot + word + progress bar. Real ingest progress, no page reload.
- **Review:** one reference at a time. Large picture, editable title, one tag list with unsure tags first (dashed), Enter for "looks right, next". Every step can be undone.
- **Settings:** two-column plain rows. Every control, no section prose.
- **Asset detail:** full-bleed preview, facts as hairline rows, facets as words, `Find similar` as a purple pill.
- **Filters:** plain text tokens, purple selected state, no chips with borders.

---

## 8. Accessibility

- Visible focus ring: 2px purple, 2px offset, on every interactive element.
- Contrast: ink on canvas ≥ 12:1; ink 2 ≥ 5:1; purple text only on large or bold type, otherwise purple is a fill or dot.
- Hit targets ≥ 44px on touch-capable surfaces; 32px minimum for desktop controls.
- Keyboard: map nodes reachable; `Esc` clears selection; search opens with `/`.
- `prefers-reduced-motion` stops all ambient motion and parallax; state transitions remain.

---

## 9. Anti-patterns

- No orange, blue, rust, or paper beige in dark mode.
- No serif display face.
- No card-with-sections chrome, no shadows, no rounded-16 containers.
- No uppercase eyebrows, no “01 —” numbering, no marketing prose in the app.
- No permanent labels on the map.
- No second accent hue for facets.
- No perpetual animation.
