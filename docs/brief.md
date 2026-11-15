# Fovica — Product Brief

**Status:** Confirmed direction · **Date:** 2026-11-15 · **Scope:** v1 / Phase 0
**Working name:** Fovica, *foh-VEE-kah*. `fovica.studio`, `.design`, `.app` are free; `fovica.com` is registered but dark.

**Promise.** One private, local place for references of any kind. Ask for a short thing — `dithering`, `red`, `wide font`, `website heroes` — and get the tightest group that proves it, with the receipts. Or the closest group, flagged at the top, in words.

Fovica is a local-first visual design library that answers facet-shaped questions with evidence. Images, font files, PDFs and URLs live in one library. The answer is not a flat grid; it is a cluster card — the exemplars, the source count, clickable claims, the runner-up and why it lost, the near-misses it excluded, and one honest sentence about confidence.

**v1 is:** one local library · four ingest types, tiered by signal quality · one query box that fills facet slots · one answer card · a thin review queue. No account, no cloud, no collaboration, no demo library.

**Not on the critical path.** Fovica ships no model and holds no API key. Deterministic extraction runs in-process: font metadata, PDF text and pages, image facts, URL snapshot. Fuzzy labels come from an OpenCode agent that picks up jobs over a local MCP server, whenever the user runs it. With the agent offline, Fovica still captures, filters, clusters and answers — with thinner evidence, and it says so.

## The three jobs

1. **Take in references.** Images, fonts, PDFs, URLs. Copy the original into the library, hash it, collapse duplicates, never block capture on analysis. A PDF is pages; a URL is a point-in-time capture; a font is metadata plus a rendered specimen.
2. **Read each one and write down what it is — with your corrections.** Facts first: family, weight, width and license from the font file; PDF text; page geometry; palette. The OpenCode agent adds fuzzy facets — medium, role, technique, layout, style, era — from a closed vocabulary, with confidence and visible evidence, or `null`. Every agent claim is a hypothesis until promoted. Accept, reject or edit; corrections stick and re-score.
3. **Answer with the tightest supporting group.** Fill facet slots, cluster the candidates, return the card. Secondary: every asset shows the group it would join.

## The five card states

| State | Trigger | What the user sees |
|---|---|---|
| **Strong** | Cluster clears the cohesion floor; ≥3 independent origins | The cluster. No banner. |
| **Emerging** | Clears the floor; 2 origins | The cluster, plus one line on what would strengthen it. |
| **Thin** | Floor missed; a cluster still exists | Prominent top banner: "Thin evidence — closest match", source count, what to add. |
| **Thin conjunction** | The two anchors have no co-visible asset | Split view: anchor A, anchor B, and the gap between them. "No single reference shows both." |
| **Nothing yet** | No candidate at all | Nearest facet values, why they are not a cluster, and a capture action. Never blank. |

Precedence, enforced in code: **never-empty beats facet strictness.** Filters are preferences that expand to the nearest values, not gates that produce a dead end.

## Trust checklist

1. **Independent sources, visibly counted.** One origin = host + collection path. Show `11 references · 6 independent sources`; clicking opens them.
2. **Every claim is clickable.** Counts, pattern claims, the runner-up, each near-miss — open the exact asset or crop. No orphan numbers.
3. **The runner-up is always on screen, with a specific reason it lost.**
4. **Excluded near-misses are named.** "Three looked like dithering but are halftone."
5. **Confidence is a sentence, not a percentage.** "Strong — six independent sources, all show the same grid."
6. **Corrections stick.** Rejected associations never reappear; accepted labels survive re-analysis.
7. **Same query, same answer, unless the library changed.**

**The 10-second test:** show the card, wait ten seconds, ask "how would you check this?" If the answer is "scroll and squint," trust wasn't designed in.

## Explicit refusals

**Not in v1:** accounts, cloud sync, collaboration, sharing, public profiles · crawling, bulk social import, background capture · video, audio, 3D, live-site analysis, image editing, moodboards · graph database, whole-library hairball · map and graph views · demo library · three-plus anchors · negation queries.

**Never:** exact typeface identification from images — family only from embedded font metadata · an agent on the critical path · an empty result, confidence theater, silent dedupe, hidden exclusions, apologetic blank states · auto-promoted agent concepts · compound tags (`website` + `hero`, never `website-hero`) · overclaimed era, designer or intent.

**Vocabulary:** the user-facing word is **cluster** (or group). "Region" stays internal and in the eval.

## Phase 0 gate

On 12 labeled queries, the cluster card beats a good filtered grid on **time-to-first-useful-reference** — and never dead-ends.
