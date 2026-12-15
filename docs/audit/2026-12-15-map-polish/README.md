# Map polish, 2026-12-15

All numbers and pictures come from the synthetic 120-reference fixture in headless Chromium.

## Grouping animation

Separate motions the eye has to follow when a query regroups the map. Unlit references used to drift each on their own vector; now a cluster steps aside as one piece or stays still.

| Query | Before: unlit references moving | Before: separate motions | After: unlit references moving | After: cluster motions | After: plan |
|---|---|---|---|---|---|
| didone | 102 | 77 | 33 | 4 | move, 888 ms |
| halftone | 99 | 72 | 56 | 6 | dissolve, 250 ms |
| warm | 111 | 77 | 40 | 4 | move, 888 ms |
| grid | 91 | 84 | 85 | 9 | dissolve, 250 ms |
| serif | 108 | 83 | 55 | 5 | dissolve, 250 ms |
| collage | 111 | 90 | 37 | 4 | move, 888 ms |

Stages for a move (didone): labels and edges fall to 0.2 over 180 ms, the move starts at 108 ms and runs 700 ms with a symmetric ease, and labels, edges and the hull come back over the last 200 ms. Under reduced motion every regroup is a 180 ms dissolve followed by a 300 ms glow on the matches, and the camera cuts.

## Stable clusters

Across didone, halftone, didone, warm and grid, home positions, cluster membership and the camera were unchanged, and after each clear every reference was back exactly where it started (largest difference 0).

## Edges

Edges are gentle arcs (bend 8% of length, at most 26 px) and highlighted links sit on a 3 px ground-coloured casing. Paint time for 120 edges was about the same before and after (0.7 to 1.1 ms against 0.5 to 1.0 ms, within run-to-run noise).

- 1-edges-before.jpg: a selected reference, straight edges.
- 2-edges-after.jpg: the same view with arcs and cased links.
