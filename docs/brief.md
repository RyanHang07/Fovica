# Fovica — Product Brief

**Status:** Confirmed direction · **Date:** 2026-11-15 · **Scope:** v1 / Phase 0
**Working name:** Fovica, *foh-VEE-kah*. `fovica.studio`, `.design`, `.app` are free; `fovica.com` is registered but dark.

**Promise.** A private field of references that answers short design questions with a cluster and its receipts. Ask `dithering`, `red`, `wide font`, `website heroes` — the field moves, one region tightens, and the side column tells you why it holds.

**v1 is:** one local library · four ingest types, tiered by signal quality · **one map as the primary surface** · one query box that bends the field · one inspector column · a thin review queue. No account, no cloud, no collaboration, no demo library.

**Not on the critical path.** Fovica ships no model and holds no API key. Deterministic extraction runs in-process: font metadata, PDF text and pages, image facts, URL snapshot. Fuzzy labels come from an OpenCode agent that picks up jobs over a local MCP server, whenever the user runs it. With the agent offline, Fovica still captures, maps, clusters and answers — with thinner evidence, and it says so.

## The map

The library is a field, not a list. Every reference is a point; points sit near what they resemble. The map is the primary surface **and** the answer surface — you never leave it to read a cluster.

| Zoom | Unit | Middle of screen | Side column |
|---|---|---|---|
| **Library** | clusters | Named regions with counts; only the strongest edges | Overview: references, origins, what's thin |
| **Region** | sub-groups | Thumbnails grow in place; the region opens up | The cluster card |
| **References** | assets | Thumbnails with citation lines | One asset: preview, origin, tags, palette |
| **Detail** | one reference | Full image, crop, specimen | Editable facets, provenance, "would join this cluster" |

**Edges are reasons.** Two kinds, drawn differently: **likeness** (visual and semantic similarity) and **shared traits** (both Didone; both from the same collection). Trait weight follows rarity — sharing `serif_didone` is a stronger edge than sharing `limited_palette`. Every edge can be clicked to see which traits it stands for.

**The field reacts, then rests.** A query bends the layout: matched references pull together, everything else eases outward, and the simulation settles in about a second. It is not perpetual motion — a field that never stops moving cannot be remembered. Clearing the query returns the field to its home arrangement, because the layout is deterministic from a fixed seed.

## The three jobs

1. **Take in references.** Images, fonts, PDFs, URLs. Copy the original into the library, hash it, collapse duplicates, never block capture on analysis.
2. **Read each one and write down what it is — with your corrections.** Facts first: family, weight, width, license, page text, palette. The agent adds fuzzy facets from a closed vocabulary, with confidence and visible evidence, or `null`. Every agent claim is a hypothesis until promoted. Corrections stick and re-shape the field.
3. **Answer with the tightest supporting group.** Fill facet slots, cluster the candidates, bend the map toward the winner, and put the card in the column.

## The five card states

| State | Trigger | What the user sees |
|---|---|---|
| **Strong** | Cluster clears the cohesion floor; ≥3 independent origins | The region holds. No banner. |
| **Emerging** | Clears the floor; 2 origins | The region, plus one line on what would strengthen it. |
| **Thin** | Floor missed; a cluster still exists | Prominent top banner: "Thin evidence — closest match", source count, what to add. |
| **Thin conjunction** | The two anchors have no co-visible asset | Two regions and the gap between them. "No single reference shows both." |
| **Nothing yet** | No candidate at all | Nearest regions, why they are not a match, and a capture action. Never blank. |

Precedence, enforced in code: **never-empty beats facet strictness.** Filters are preferences that expand to the nearest values, not gates that produce a dead end.

## Trust checklist

1. **Independent sources, visibly counted.** One origin = host + collection path. Show `11 references · 6 independent sources`; clicking opens them.
2. **Every claim is clickable.** Counts, edges, the runner-up, each near-miss — open the exact asset, crop, or shared-trait list. No orphan marks.
3. **The runner-up is always on screen, with a specific reason it lost.**
4. **Excluded near-misses are named.** "Three looked like dithering but are halftone."
5. **Confidence is a sentence, not a percentage.** "Strong — six independent sources, all show the same grid."
6. **Corrections stick.** Rejected associations never reappear; accepted labels survive re-analysis.
7. **Same query, same answer, same field.** Unless the library changed.

**The 10-second test:** show the region, wait ten seconds, ask "how would you check this?" If the answer is "scroll and squint," trust wasn't designed in.

## Explicit refusals

**Not in v1:** accounts, cloud sync, collaboration, sharing, public profiles · crawling, bulk social import, background capture · video, audio, 3D, live-site analysis, image editing, moodboards · graph database, whole-library edge hairball · perpetual animation · demo library · three-plus anchors · negation queries.

**Never:** exact typeface identification from images — family only from embedded font metadata · an agent on the critical path · an empty result, confidence theater, silent dedupe, hidden exclusions, apologetic blank states · auto-promoted agent concepts · compound tags (`website` + `hero`, never `website-hero`) · overclaimed era, designer or intent.

**Vocabulary:** the user-facing word is **cluster** (or group). "Region" stays internal and in the eval.

## Phase 0 gate

On 12 labeled queries, **map + inspector** beats a good filtered grid on **time-to-first-useful-reference** — and never dead-ends.
