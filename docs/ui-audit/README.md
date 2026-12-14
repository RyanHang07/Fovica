# Fovica UI audit: three lenses, cross-compared (2026-11-17)

Three independent read-only audits ran on separate agents. Each had the same brief, the same 13 desktop screenshots (synthetic 120-reference fixture, dark theme) and the same scorecard format:

| Lens | Report | Method |
|---|---|---|
| Impeccable (v4.9.2) | [impeccable.md](impeccable.md) | critique + audit procedures, Operate mode. A degraded run: the skill's downloaded launcher binary was deliberately not executed. |
| Modern web guidance | [modern-web.md](modern-web.md) | Platform best-practice searches, plus runtime probes in headless Edge (real wheel input, font loading, first-paint theme) |
| frontend-design | [frontend-design.md](frontend-design.md) | Aesthetic direction and distinctiveness, AI-template tells |

## Scorecard (1–10)

| Area | Impeccable | Modern web | Frontend-design | Mean | Agreement |
|---|---|---|---|---|---|
| Visual identity | 7 | 6 | 5 | **6.0** | high |
| Typography | 5 | 4 | 4 | **4.3** | high |
| Color & contrast | 4 | 5 | 4 | **4.3** | high |
| Layout & hierarchy | 6 | 6 | 6 | **6.0** | unanimous |
| Map legibility | 4 | 5 | 3 | **4.0** | high |
| Inspector / cluster card | 5 | 6 | 5 | **5.3** | high |
| Secondary screens | 6 | 5 | 7 | **6.0** | split (MW penalises the scroll bug) |
| Interaction & feedback | 6 | 6 | 5 | **5.7** | high |
| Accessibility | 4 | 5 | 4 | **4.3** | high |
| Motion | 6 | 6 | 6 | **6.0** | unanimous |
| CSS / code craft | 5 | 5 | 5 | **5.0** | unanimous |
| Consistency with own spec | 4 | 5 | 4 | **4.3** | high |
| **Overall** | | | | **≈5.1** | |

No area differs by more than 2 points between lenses. The scores agree closely.

## Consensus findings (confirmed independently by 2–3 lenses)

| # | Sev | Finding | Lenses | Evidence |
|---|---|---|---|---|
| C1 | P0/P1 | **The neon edges never render.** `MapCanvas.readPalette` passes a token palette built from `--ink-3` grey, so `EdgeRenderer.DEFAULT_PALETTE` (neon) is dead code. Edges are also multiplied by about 0.22 when zoomed out. The owner's last two requests are not visible. | I, F (verified by hand) | `MapCanvas.tsx:249-279, 1348`, `EdgeRenderer.ts:36,183` |
| C2 | P0/P1 | **The UI font is not Geist.** Tokens ask for `'Geist'`, but Fontsource registers `'Geist Sans'`, so all UI text renders in Segoe UI. Mono 700 is faux-bolded. | MW, F (verified) | `tokens.css:38`, `NodeCard.tsx:36` |
| C3 | P1 | **Microtype is too small and too faint.** About 85–102 declarations are 7–10px, all in px (dark-13 at 200% looks identical). `--ink-3` text is about 2.85–3.39:1. This breaks the spec's own 11–12px floor. | I, MW, F | `app.css`, every `*.css` |
| C4 | P1 | **Map colour does not identify groups.** Nodes are coloured by primary facet, but labels name clusters. There is no legend, ten clusters share about six hues, labels are anchored off-cluster and collide, and no thumbnails show at the default zoom. | I, F (MW partly) | dark-01, dark-05, `MapCanvas.tsx:296,651-660,794` |
| C5 | P1 | **Inspector numbers contradict the map.** "wide font" says 5 refs while about 12–13 dots light up. "glitch" says 2 while about 10 light up. "brutalist web" says 0 above four thumbnails. The same receipt is reused. This violates the spec rule that every visible count comes from the same cluster result. | I, F | dark-02/03/05 |
| C6 | P1 | **Grade styling is inverted.** "Strong" gets a tiny tick, while "Thin" gets a loud salmon slab. | I, F | `ClusterCard.css:52-53` |
| C7 | P2 | **The filter chip row overflows** (1711px in 1060px) with the scrollbar hidden and no cue. The "N in field" status is off-screen. | I, MW | dark-01, dark-10 |
| C8 | P2 | **Nav icons touch their labels**, and the inspector kicker is duplicated. | I, MW, F | dark-01, topbar |
| C9 | P2 | **Dark facet palette is dead code.** `--facet-*` has no dark override, so the light ColorBrewer hues are used on near-black. | F, I | `tokens.css:27-35` |
| C10 | P2 | **Template tells.** Mono-caps eyebrows on every page, a 2×2 stat grid, 01–06 numbering, coloured left-border callouts, a pastel-blue primary button. | I (as craft-floor bans), F | all screens |

## Found by only one lens (still credible)

- **Modern web guidance only:**
  - **P0: wheel scrolling is broken outside the map.** Global Lenis in `main.tsx:17-21` hijacks the wheel. The inspector and route bodies cannot be wheel-scrolled; this was probed at runtime. This is the most serious bug, and screenshots cannot show it, which is why the other two lenses missed it.
  - The light theme flashes on first paint because `data-theme` is set in an effect.
  - There are no `forced-colors` (Windows High Contrast) rules.
  - The chips mix `aria-pressed` with `aria-expanded`.
  - Popovers are positioned by JS instead of with popover/anchor positioning.
  - Canvas text draws before `document.fonts.ready`.
- **Impeccable only:**
  - The map canvas has `outline:none` with no focus replacement.
  - Reduced motion is a blanket 0.01ms kill, not an authored alternative.
  - Review shows "Proposed None".
  - "Formats 4" disagrees with the Format filter's 12 values.
  - The spec says light is the default; the code defaults to dark.
- **frontend-design only:**
  - Neon would clash with the warm ink-on-paper spec even if it rendered. Get strength from brightness and stroke weight in a warm ink family.
  - Region positions jump between queries, which breaks spatial memory.
  - Direction proposal: a "naturalist's field atlas at night".

## Where the lenses disagree

- **Neon edges.** Impeccable and modern web treat the missing neon as a bug to fix. Frontend-design says to fix the wiring but not ship neon, because it contradicts the spec. This is a product decision for the owner.
- **Secondary screens.** Frontend-design rates them the most committed surfaces (7). Modern web marks them down (5) only because they can't be scrolled. Visually, all three agree they're good.
- **Identity.** Impeccable sees an authored identity (7). Frontend-design sees an authored *editorial* layer on top of a generic *graph-tool* layer (5). Both are describing the same split.

## Bottom line

The look is a warm, dark, editorial reading surface: Newsreader headlines with full stops, ink-and-paper darks, honest copy. It is credible and above template level on the secondary pages and the inspector's bones. The hero surface, the map, is the weakest part. At the default zoom it reads as generic coloured dots with near-invisible grey edges and tiny detached mono labels. The latest requested changes (neon edges) are not on screen because of a wiring bug. Under that, three cheap bugs drag down every score: the font family name, Lenis hijacking the wheel, and inspector counts that don't match the map. Fixing C1, C2 and the Lenis wheel bug, then C3–C5, would likely move the overall score from about 5 to about 7 without any redesign.
