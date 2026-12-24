# Fovica icon: design DNA

Source of truth for icon rounds, using the method from the Bridge project
(rounds 1 to 20 there). Every round's verdicts update this file.

## Final: R4-09
Drawn by `node design/icon/build.mjs <empty folder>`, which writes
`app/public/favicon.svg` and the PNG sizes for `icon.ico`. Up to 32 px it uses a
sturdier drawing of the same mark, so the triangle stays open.

## How a round works
- A board in `design/icon/round-N.html` with stable IDs (R1-07). `node
  design/icon/shot.mjs round-N` makes the picture.
- Ryan answers KEEP / PUSH / COMBINE / KILL with IDs and, if possible, a reason.
- The next round changes one trait at a time on what was kept.
- Every mark is judged at 160, 64, 36, 24 and 18 px, in a dark and a light
  taskbar, and in one color.

## Meaning
The fovea is the small spot in the eye that sees sharply. Fovica holds many
references and answers with one group: many things, one point of focus.

## Locked (from DESIGN.md)
- Near-black `#101014`, warm white `#F2F1F4`, one purple `#7C5CFF`.
- Purple means the answer. One purple piece at most, and less of it than white.
- No gradients, glow, outlines or second accent color.
- Must be legible at 18 px.

## Assumed from Bridge until Ryan says otherwise
- Solid shapes, no outline versions.
- Pieces look like one family and one construction, not shapes side by side.
- Tight gaps; no needle tips.
- No AI sparkles, faces or mascots.
- No letters. The hidden F (R1-12) was not kept either.

## Prefer (from keeps)
- Round forms around one off-center point (R1-05 to 08).
- Dots or a curve drawn toward that point (R1-09, 10).
- One tapering curve that wraps around the answer (R2-12, parent of round 3).
- **Parent since round 4: R3-15**, that curve with two loose dots. Ryan asked for
  lines from the dots to the purple one, to show part of the graph.

## Not kept
| Trait | Round |
|---|---|
| Square tiles and mosaic (01 to 04) | R1 |
| Stacked bars (11), letter F (12) | R1 |

## Watch out for
- Chrome's logo (R1-07), a plain eyeball (R1-05), a loading spinner (R1-10).
- Two linked dots can look like a snail's eye stalks (R4).
- Links thinner than about 5 units of 100 fade at 18 px.
- Dots smaller than about 9 units of 100 vanish at 18 px.

## Changelog
| Round | What it tried | Learned |
|---|---|---|
| R1 | Three parents, four marks each: A mosaic with a focus, B depth, C the map bends | KEEP 05 to 10. No reasons given |
| R2 | One change per kept mark (01 to 12), then four mixes (13 to 16) | KEEP R2-12, explore close to it. No reasons given |
| R3 | One change each to R2-12: weight and length, direction and focus, curve, company | KEEP R3-15, and link its dots to the answer |
| R4 | R3-15 with links: line weight and color, dots, what connects, small-size versions | FINAL: R4-09, the dots linked to each other too |
