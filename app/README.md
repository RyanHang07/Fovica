# Fovica app

React 19 + Vite 8 + TypeScript front end for Fovica. The desktop shell (Tauri 2) and the Python sidecar are separate slices; this app can run in a browser against a deterministic synthetic fixture, and switches to real assets, layout and query results when the sidecar is reachable at `http://127.0.0.1:8765`.

## Run

```powershell
cd app
npm install
npm run dev
npm run build
```

`npm run build` runs `tsc -b` first. A component is not done until that passes.

## Sidecar

The app reads assets/layout/edges from the sidecar and falls back to the fixture
only when it is absent or empty. In dev, start it explicitly:

```powershell
cd sidecar
python -m fovica --port 8765 --token dev `
  --db C:\Users\ryanh\AppData\Local\Temp\opencode\sidecar-data\fovica.db `
  --library C:\Users\ryanh\AppData\Local\Temp\opencode\sidecar-data\library `
  --corpus C:\Users\ryanh\Documents\GitHub\fovica\corpus --dev
```

`--port 0` prints a ready JSON line with the chosen port; the packaged app is
supposed to spawn it that way, but Tauri does not do so yet. See
[`../docs/current-state.md`](../docs/current-state.md) (N1).

## Audit

The performance and clarity audit runs against a production build and the real
library, not the fixture. From the repo root, start the sidecar on a copy of the
real DB:

```powershell
python audit/runtime.py
```

In a second terminal:

```powershell
cd app
npm run audit
```

`npm run audit` builds the app, serves it on `:4173`, and writes JSON plus
screenshots to `audit/artifacts/<run>/`. Set `FOVICA_AUDIT_HEADED=1` to watch the
run. The plan, metric definitions and findings are in
[`../docs/audit/`](../docs/audit/).

## Structure

One screen: a full-bleed PixiJS field with one library window on the right. Search keeps the window beside the map. Every other page (Library, Clusters, Upload, Approve, Audit, Settings) takes over the screen; the map shrinks to a live corner preview that returns home on click. The takeover runs inside a View Transition (`document.startViewTransition`), so the browser morphs the window and the map and nothing reflows per frame.

| Area | Files |
|---|---|
| Field (3D map) | `src/field/scene.ts`, `src/field/FieldCanvas.tsx` |
| Library window | `src/field/FieldPanel.tsx`, `src/field/Controller.tsx`, `src/field/Mosaic.tsx`, `src/field/Pages.tsx` |
| Search + types | `src/field/search.ts`, `src/field/kind.ts` |
| Takeover pages | `src/review/ReviewQueue.tsx` (Approve), `src/capture/CaptureInbox.tsx` (Upload), `src/settings/Settings.tsx`, `src/asset/AssetDetail.tsx` (detail on any page) |

Shared files: `src/App.tsx`, `src/types.ts`, `src/state/MapState.tsx`, `src/data/*`, `src/lib/query.ts`, `src/styles/tokens.css`, `src/styles/app.css`, `src/field/field.css`.

## Rules

- Use tokens from `src/styles/tokens.css`. Do not add a second palette.
- Component CSS lives beside the component and is imported by it. Prefix classes per area (`fld-`, `review-`, `capture-`, `asset-`, `settings-`; `fv-` for the app shell). No global element selectors outside `app.css`.
- Do not add dependencies. Runtime: `pixi.js`, `@tanstack/react-query`, `@phosphor-icons/react`, the Tauri plugins, and the Sora and Noto Sans font packages.
- No per-item DOM inside the field. Pixi draws it; DOM is the window and its chrome.
- Reduced motion is a first-class path: page switches skip the view transition, and the scene stops easing.
- Every visible count comes from the same cluster result (`ClusterResult.memberIds`).
- The user-facing word is **cluster** or **group**. "Region" is internal.

## Fixture

`src/data/mock.ts` builds 120 synthetic references from `synthetic-data.js` (copied from the map prototype). Thumbnails are deterministic local SVG previews. The fixture is the fallback for browser-only dev and Playwright; it is not a demo library and must not appear in a packaged build. Only `import.meta.env.DEV` can activate it, and the map then shows a “Synthetic demo data · not your library” banner.

Append `?empty=1` to the dev URL to preview a fresh install: the fixture is
suppressed and the three-step first run appears. A packaged build with no library
does the same without the flag. Query results come from `src/lib/query.ts` and
cover the five states:

| Query | State |
|---|---|
| `wide font` | strong |
| `glitch` | thin |
| `red` | strong |
| `website heroes` | strong |
| `didone editorial` | emerging |
| `diagonal gradient mesh` | nothing yet |
| `brutalist web` | thin conjunction |

`dithering` is strong in the synthetic fixture because the fixture assigns it eight references; the real corpus has one dithering asset, where the card should be thin. The fixture is for component states, not threshold calibration.

The real sidecar replaces the fixture behind the same `Asset`, `Edge`, `LayoutRow` and `ClusterResult` types.
