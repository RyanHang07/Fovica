# Fovica icon: design DNA

Source of truth for icon rounds, using the method from the Bridge project
(rounds 1 to 20 there). Every round's verdicts update this file.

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
- Bridge dropped letters as a mark. Fovica's current icon is an F, so one hidden F
  stays in round 1 to test that.

## Changelog
| Round | What it tried | Learned |
|---|---|---|
| R1 | Three parents, four marks each: A mosaic with a focus, B depth, C the map bends | Waiting for verdicts |
