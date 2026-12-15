# Map and tag editing review, Dec 15 2026

Screenshots from the dev build on the synthetic 120-reference fixture, 1440x900, headless Chromium with SwiftShader. `before-` is f56c85c, `after-` is this branch.

## Map

| Measure | Before | After |
|---|---|---|
| Idle drawing, 120 refs (render CPU per 3 s) | 84 ms | 0 |
| Idle frame p95, 120 refs | 133 ms | 17 ms |
| Page switch, 120 refs: long tasks | 12, 1890 ms total, worst 317 ms | 6, about 454 ms total, worst 84 ms |
| Page switch: renderer resizes | 2 per switch, 125 to 275 ms each | 0 |
| Heap, 120 refs | 77 MB | 68 MB |
| Idle drawing, 960 refs | 137 ms | 0 |
| Page switch, 960 refs: long tasks | 18, 4.5 s total, worst 916 ms | 11, 2.65 s total, worst 396 ms |
| Zoom, 960 refs: worst long task | 351 ms | none |
| Heap, 960 refs | 116 MB | 86 MB |
| Previews loaded at the overview, 960 refs | all of them | none (they load as you zoom in) |

SwiftShader frame times swing a lot between runs, so long tasks, CPU and heap are the reliable numbers. Real frame rates need a check on the target Windows PC.

What the map shots show:
- Overview: dots and edges only. Before, every preview drew at once and hid the edges.
- Selected: the selected reference shows its preview, its own links draw bright, the rest of the web fades.
- Zoomed in: previews are framed, sized to the space between nodes, and readable. Unrelated previews dim while something is selected.
- Library page: the corner map is the whole map scaled down, with no redraw during the switch.

## Tag editing

Before, tags (the Attributes list) were read-only and sat about two screens below the title. Only the top 5 concept proposals could be changed, one value at a time, by free text that saved typos as new values. There was no way to add a tag, and no way to move to the next reference without going back to the grid.

After, a Tags block sits right under the title, in the first view.

| Job | Before | After |
|---|---|---|
| Add a tag to the selected map node | not possible | T, type 2 or 3 letters, Enter |
| Remove a tag | only for the top 5 proposals: scroll, Reject | one click on the tag's × |
| Change a value | scroll, Edit, type the exact name, Enter | type, Enter (a full field swaps its last value, shown before you pick) |
| Move to the next reference | Back, find the next tile, click | Alt+Down from the box (cursor stays there), or J / K, or the arrows |
| Tag 10 references, one tag each | not possible | about 3 keys plus typing per reference, no mouse |

Other fixes in the same pass:
- Only known values can be picked. Unknown text shows "No matching tag".
- Saving shows "Saving…", then "Saved", or the reason it wasn't saved. Toasts now wait for the result.
- Review actions on the Approve page no longer empty the list after a library write (the client read the wrong part of the response).
- Escape in the tag box clears it and keeps the reference open.
