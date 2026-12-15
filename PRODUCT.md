# Fovica — Product

A private, local library for visual references. Its primary surface is a map of the library; its job is to answer short, facet-shaped queries with the tightest group of references that proves the answer, and with receipts.

`FOVICA` is desktop-only. One library, one map, one query box, one evidence panel.

**Status:** v0. Visual implementation restarted 2026-11-18. Product truth, data layer, sidecar, query engine, and map interaction logic are unchanged.

---

## What it does

1. **Takes in references.** Images, fonts, PDFs, URLs. The original is copied into the library, hashed, deduplicated. Capture never blocks on analysis.
2. **Describes each one.** Facts first: font family/weight/width, PDF text and pages, image dimensions and palette, URL snapshot. Fuzzy facets come from an offline agent with confidence and visible evidence.
3. **Answers with a group.** The map bends toward the winning group, the evidence panel shows its references, runner-up, near misses, and one confidence sentence.

The user-facing word is **group**. "Region" is internal and stays in the eval.

---

## Rules

- **The map is the answer surface.** You never leave it to read a group. The panel is evidence, not a destination.
- **Never empty.** A thin result is labelled thin and shows the closest group. No candidate at all shows the nearest facet values and a capture action.
- **One answer.** The lit graph and the evidence panel read the same result object. There is no second query engine in the renderer.
- **Edges explain themselves.** Every edge opens the traits or likeness that created it. Grouping edges (shared traits only) are labelled as such.
- **Facts before guesses.** Typeface family comes only from embedded font metadata. Agent claims are hypotheses until promoted.
- **The agent is never on the critical path.** Capture, filter, group, and answer all work offline, with thinner evidence, stated as such.
- **Deterministic positions.** The same library produces the same map. A query bends it; clearing the query returns it.
- **Checking is cheap.** Counts, edges, runner-up, and near misses all open the references behind them.
- **Confidence is a sentence**, not a percentage.
- **Local only.** No accounts, no sync, no sharing, no telemetry.

---

## Scale

100–500 references in v0. Quality at personal scale beats breadth.

---

## Explicitly out of scope

Accounts, cloud sync, collaboration, sharing, public profiles · crawling or bulk social import · video, audio, 3D scenes, live-site analysis, image editing, moodboards · a graph database · a whole-library edge hairball · perpetual animation · a demo library · three or more query anchors · negation queries · typeface identification from images · auto-promoted agent concepts.

---

## v0 limits, stated plainly

- The 120-asset fixture carries authored edges. An ingested library has no semantic edges yet; it is drawn with facet-neighbor links that mean *grouped by shared traits*, not *looks alike*. Likeness edges land in v0.1.
- Enrichment facets are thinner than the product eventually needs. Thin evidence is a normal state, not a bug.
- Ingest, review, settings, and detail keep their existing behavior in v0; only their visual language changes.

---

## Build rules

- Desktop only. Tauri shell.
- Do not commit without being asked.
- Any destructive file operation under your user folder (`%USERPROFILE%`) requires explicit approval.
- `npm run build` must pass before a surface is considered done.

---

## References

- `DESIGN.md` — the visual world and component rules.
- `docs/brief.md` — original product brief and five card states.
- `docs/build-plan.md` — slices, database, eval.
- `.opencode/plan/fovica-v0-redesign-plan.md` — redesign decisions and work breakdown.
