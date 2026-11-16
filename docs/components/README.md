# Fovica Component Specs (v0)

Multi-agent build contract. Each file is a self-contained component spec.
This directory is the versioned copy of the planning contract (mirrored
2026-11-15); if the two ever diverge, update this copy and the implementation
together.

Read `00-design-language.md` FIRST, then the specific component.

| # | File | Component |
|---|---|---|
| 00 | `00-design-language.md` | Visual design language (tokens, type, spacing, motion, a11y) |
| 01 | `01-map-canvas.md` | MapCanvas (Canvas 2D, d3-force, semantic zoom) |
| 02 | `02-node-card.md` | NodeCard (render helper, 3 zoom tiers) |
| 03 | `03-inspector-column.md` | InspectorColumn (right reading column) |
| 04 | `04-search-bar.md` | SearchBar (combobox, suggestions) |
| 05 | `05-filter-chips.md` | FilterChips (facet filters) |
| 06 | `06-cluster-card.md` | ClusterCard (strongest region answer) |
| 07 | `07-edge-renderer.md` | EdgeRenderer (canvas draw module) |
| 08 | `08-review-queue.md` | ReviewQueue (batch accept/reject) |
| 09 | `09-capture-inbox.md` | CaptureInbox (drop zone, URL, status) |
| 10 | `10-asset-detail.md` | AssetDetail (preview + analysis) |
| 11 | `11-settings.md` | Settings (provider, budget, privacy, etc.) |

## Multi-Agent Assignment

- **Agent: Layout** → MapCanvas (d3-force, positions, re-heat)
- **Agent: Render** → NodeCard, EdgeRenderer (canvas draw)
- **Agent: Interaction** → pan/zoom, hit-test, keyboard nav
- **Agent: Inspector** → InspectorColumn, ClusterCard
- **Agent: Search** → SearchBar, FilterChips
- **Agent: Data** → ReviewQueue, CaptureInbox, AssetDetail, Settings

Each agent owns its files; shared state via `MapState` context (MapCanvas).