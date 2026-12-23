# Fovica

A private, local library for visual references that answers short design questions with a cluster and its receipts.

Ask `dithering`, `red`, `wide font`, `website heroes`. Get the tightest group of references that proves it — exemplars, independent-source count, clickable evidence, the runner-up and why it lost, the near-misses it excluded, and one honest sentence about confidence. When the evidence is thin, it says so at the top. It never returns nothing.

**Status:** Phase 0 in build. The 60-asset corpus, the map/window surface and the
query engines are in place. The packaged app cannot yet start its sidecar, the
library spine and deterministic fact store are incomplete, the enrichment loop
and eval harness are not started, and the answer card is not rendered. See
[`docs/current-state.md`](docs/current-state.md) for the verified matrix and the
N1–N10 slice plan.

## Principles

- **Local only.** No accounts, no sync, no sharing. Your references stay in one folder on your machine.
- **Facts before guesses.** Font family, weight and width come from the font file. The agent never identifies a typeface from an image.
- **The agent is never on the critical path.** Capture, filter, cluster and answer all work with the enrichment agent offline — with thinner evidence, stated as such.
- **Checking is cheap.** Every number on a card opens the rows behind it.
- **Never empty.** A thin result is labelled thin. A missing result shows the nearest facet values and a capture action.

## Stack

Tauri shell · React + TypeScript UI · Python sidecar (FastAPI, SQLite) · OpenCode agent over MCP for enrichment.

No model ships with the app. There is no API key to configure.

## Layout

```
app/        React + Vite front end
shell/      Tauri 2 desktop shell
sidecar/    Python: ingest, facts, clustering, MCP server
schema/     facet dictionary + enrichment JSON Schema
corpus/     seed evaluation assets and manifest (files gitignored)
sourcing/   gallery harvest, review queue and pre-bulk backup
evals/      labeled queries and the Phase 0 harness
docs/       brief, runtime agent spec, build plan
```

## Run the app

```powershell
cd app
npm install
npm run dev
```

The browser build uses a deterministic synthetic fixture until the sidecar client lands. `npm run build` must pass before a component is considered done.

## The single gate

> On 12 labeled queries, the cluster card beats a good filtered grid on time-to-first-useful-reference — and never dead-ends.

Nothing else is built until that holds.

## Docs

- [`docs/brief.md`](docs/brief.md) — product brief
- [`docs/agent-spec.md`](docs/agent-spec.md) — enrichment loop, schema, promotion rules
- [`docs/build-plan.md`](docs/build-plan.md) — slices, database, eval
- [`docs/components/`](docs/components/) — canonical component specs and multi-agent build contract
- [`sourcing/README.md`](sourcing/README.md) — allowlist-gated harvest, queue and backup scripts
- [`app/README.md`](app/README.md) — app stack, component ownership, fixture states
