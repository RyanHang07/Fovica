# Fovica — Visual Design Language (v0)

**For multi-agent utilization.** Every agent building a Fovica component MUST read this
file first, then the specific component spec. All values here are canonical;
do not invent alternatives.

---

## 0. Design Read

Reading Fovica as: **data-exploration tool for visual designers**, with a
**map-first editorial language**, leaning toward **Tailwind v4 + GSAP + d3-force +
Canvas 2D**, with a **restrained, warm, ink-on-paper aesthetic** (not
dashboard-default, not AI-purple).

Dials: `DESIGN_VARIANCE: 7` / `MOTION_INTENSITY: 5` / `VISUAL_DENSITY: 5`.

---

## 1. Color Tokens

### Light mode (default)
| Token | Value | Use |
|---|---|---|
| `--bg` | `#f7f5f0` (warm paper) | Page background |
| `--surface` | `#ffffff` | Cards, inspector |
| `--surface-2` | `#f0ede6` | Nested surfaces |
| `--ink` | `#1a1814` (warm near-black) | Primary text |
| `--ink-2` | `#4a4640` | Secondary text |
| `--ink-3` | `#8a857d` | Tertiary / metadata |
| `--line` | `#e2ded6` | Borders, dividers |
| `--accent` | `#1f3a5f` (deep ink-blue) | Primary accent, focus rings |
| `--accent-2` | `#c23b22` (terracotta) | Secondary accent (sparingly) |

### Dark mode
| Token | Value |
|---|---|
| `--bg` | `#0f0e0c` |
| `--surface` | `#1a1814` |
| `--surface-2` | `#232019` |
| `--ink` | `#e8e4dc` |
| `--ink-2` | `#a8a39a` |
| `--ink-3` | `#6b665e` |
| `--line` | `#2e2a24` |
| `--accent` | `#7ba3d4` |
| `--accent-2` | `#e07a5f` |

### Facet hues (colorblind-safe, ColorBrewer qualitative)
| Facet | Hue | Badge |
|---|---|---|
| Typography | `#1f78b4` | TY |
| Technique | `#33a02c` | TC |
| Photography | `#e31a1c` | PH |
| Layout | `#ff7f00` | LY |
| Style/Era | `#6a3d9a` | ST |
| Color | `#b15928` | CL |
| Subject | `#a6cee3` | SB |
| Artifact/role | `#fdbf6f` | AR |
| Medium | `#cab2d6` | MD |

Rules: one hue per top-level facet; concepts within a facet vary by lightness,
not hue. Every color meaning also has a shape/pattern/text redundant encoding.
No pure `#000000` / `#ffffff`.

---

## 2. Typography

- **UI font:** `Inter` is discouraged. Use `Geist` (sans) + `Geist Mono`.
- **Display/region titles:** `Fraunces` is banned. Use `Cabinet Grotesk` or
  `GT Walsheim` (serif only if brief explicitly demands editorial; default sans).
- **Sizes:** 11px (dot labels, never shown), 12px (metadata), 13px (node
  labels), 14px (body), 16px (card titles), 20px (region title).
- **Line height:** 1.4 body, 1.2 labels.
- **Truncation:** node labels truncate at 24 chars with ellipsis; full label on
  hover tooltip. Never wrap on canvas.

---

## 3. Spacing & Shape

- **Spacing scale:** 4, 8, 12, 16, 24, 32, 48, 64 (px). Use multiples of 4.
- **Corner radius:** ONE system per page. Fovica uses `8px` for cards, `4px`
  for chips, `9999px` for pills/badges. Do not mix.
- **Shadows:** tinted to background hue. No pure-black drop shadows.
  - Card: `0 2px 8px rgba(26,24,20,0.08)`
  - Elevated: `0 8px 24px rgba(26,24,20,0.12)`
- **Max content width:** `max-w-7xl` (1280px) for the app shell.

---

## 4. Motion (GSAP + Motion)

### Libraries
- **GSAP + ScrollTrigger** for scroll-driven, pinned, scrubbed animations.
- **Motion (`motion/react`)** for component-level enter/exit, layout animations.
- **NEVER mix GSAP and Motion in the same component tree.**
- **d3-force** for the map layout (not GSAP-driven).

### Easing
- Default: `power2.out` (GSAP) / `[0.16, 1, 0.3, 1]` (Motion).
- Enter: `power3.out`. Exit: `power2.in`. Scrub: `none` (linear).

### Durations
- Micro-interactions: 150ms.
- Enter/exit: 250–400ms.
- Layout transitions: 300ms.
- Scroll scrub: 0 (instant, scrubbed by scroll position).

### Reduced motion
- `prefers-reduced-motion: reduce` → disable force simulation, instant layout
  with 200ms crossfade. All `MOTION_INTENSITY > 3` gated.

### Canonical patterns (from gsap-core skill)
- **Sticky stack:** `start: "top top"`, `pin: true`, scale/opacity driven by
  next card's trigger.
- **Horizontal pan:** `start: "top top"`, `pin: true`, `end: +=distance`,
  `scrub: 1`.
- **Scroll reveal:** Motion `whileInView` with `viewport={{ once: true }}`.
- **NO `window.addEventListener('scroll')`.** Use Motion `useScroll()` or
  ScrollTrigger.

---

## 5. Accessibility (WCAG 2.2 AA minimum, AAA for labels)

- Contrast: 4.5:1 body, 3:1 large text / non-text.
- Keyboard: full tab order, arrow-key spatial nav on map, Enter/Escape, `/`
  for search.
- Screen reader: ARIA labels on all nodes, live regions for progress/grade
  changes.
- Reduced motion, high-contrast mode, dark mode all supported.
- Min touch target: 44×44px.
- Focus ring: 2px solid `--accent`, 2px offset, `:focus-visible` only.

---

## 6. Anti-Patterns (Fovica-specific)

- NO em-dashes anywhere.
- NO purple/blue AI gradient defaults.
- NO three-equal-card feature rows.
- NO pure black/white.
- NO div-based fake screenshots.
- NO perpetual motion on the map (hard stop at settle).
- NO color-only encoding (redundant shape/pattern/text).
- NO Inter as default font.
- NO Fraunces or Instrument_Serif.
- NO `h-screen` (use `min-h-[100dvh]`).
- NO `window.addEventListener('scroll')`.

---

## 7. Multi-Agent Contract

- Every component spec lives in `fovica-components/XX-name.md`.
- Agents MUST read `00-design-language.md` before implementing any component.
- Use only the tokens, fonts, spacing, and motion rules defined here.
- If a component needs a value not defined here, propose it in the component
  spec's "Open questions" section — do not invent silently.
- All components must pass the Pre-Flight Check in each component spec.