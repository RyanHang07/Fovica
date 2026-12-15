# Batch tagging and undo (2026-12-15)

Screenshots use the synthetic 120-reference fixture only.

1. `1-picked.jpg`: Library with Select on. Three references picked; the bar lists their tags with how many carry each.
2. `2-add-to-all.jpg`: typing in "Add a tag to all" lists known values only.
3. `3-added-with-undo.jpg`: the result names how many changed and how many were skipped because the facet was full, with Undo.

How it behaves
- Select, or Ctrl/Cmd-click a tile, starts picking. Shift-click picks the run between two tiles in reading order. Escape or Done stops.
- Adding never swaps a value out. A reference whose facet is already full is left alone and counted.
- A batch is saved as one request and undone as one change.
- Undo reverses the last tag change, single or batch: from the toast, from "Undo" beside "Saved" in the reference panel, or with Ctrl+Z (Cmd+Z) when no text box has its own text to undo.
