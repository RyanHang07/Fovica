# Fovica

A private, local library for visual references that answers short design questions with a cluster and its receipts.

Ask `dithering`, `red`, `wide font`, `website heroes`. Get the tightest group of references that proves it — exemplars, independent-source count, clickable evidence, the runner-up and why it lost, the near-misses it excluded, and one honest sentence about confidence. When the evidence is thin, it says so at the top. It never returns nothing.

**Status:** pre-build. Phase 0 plan complete, implementation starting.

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
evals/      labeled queries and the Phase 0 harness
docs/       brief, runtime agent spec, build plan
```

## The single gate

> On 12 labeled queries, the cluster card beats a good filtered grid on time-to-first-useful-reference — and never dead-ends.

Nothing else is built until that holds.

## Docs

- [`docs/brief.md`](docs/brief.md) — product brief
- [`docs/agent-spec.md`](docs/agent-spec.md) — enrichment loop, schema, promotion rules
- [`docs/build-plan.md`](docs/build-plan.md) — slices, database, eval
