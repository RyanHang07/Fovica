# Fovica — Runtime Agent Spec (v1 / Phase 0)

**Status:** Build-ready · **Date:** 2026-11-15
**Scope:** the OpenCode enrichment loop only. Clustering, UI and eval live in the build plan.

---

## 1. Role and boundary

Fovica ships no model and stores no provider credentials. All fuzzy semantic labelling comes from an **OpenCode agent the user runs**, which pulls jobs from the Fovica sidecar over MCP and returns typed JSON.

| Concern | Owner |
|---|---|
| Font family, weight, width, license | `fontTools` — deterministic fact |
| PDF page count, page rasters, extracted text | `pypdfium2` / `pypdf` — deterministic fact |
| Image dimensions, aspect, dominant palette | Pillow — deterministic fact |
| URL title, meta, screenshot | Playwright — deterministic capture |
| Medium, role, technique, layout, style, era, typography class | **Agent — hypothesis** |
| One-line description used for text matching | **Agent — hypothesis** |

The agent may never write a fact. It cannot identify a typeface family, name a designer or client, or assert a year.

**Degradation contract.** Every query must return something with the agent never having run. Facts-only libraries cluster on font metadata, palette, aspect and capture type. Cohesion is weaker and the card grades down accordingly. Nothing in the app blocks on enrichment.

---

## 2. Transport

The Python sidecar exposes an MCP server on `127.0.0.1:<random port>` with a bearer token written to `.fovica/mcp.json`. The user registers it once in their OpenCode config:

```jsonc
{
  "mcp": {
    "fovica": {
      "type": "remote",
      "url": "http://127.0.0.1:PORT/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Only a loopback bind. No LAN exposure. The server starts and stops with the app; when the app is closed the tools simply do not exist.

**Three tools. No more.**

| Tool | Purpose |
|---|---|
| `fovica_next_batch` | Lease up to N pending jobs, return asset metadata, thumbnail paths, deterministic context |
| `fovica_submit_result` | Submit validated payloads for a batch |
| `fovica_fail_job` | Report a job as unprocessable, with a reason |

There is deliberately no tool for browsing the library, editing assets, or writing facts. Blast radius is one batch.

---

## 3. Job lifecycle

```
queued ──lease──▶ running ──submit──▶ done
                      │                 │
                      ├──lease expiry──▶ queued  (attempts += 1)
                      ├──fail_job─────▶ failed
                      └──attempts > 3─▶ failed_permanent
```

- **Lease:** 15 minutes from `next_batch`. Expiry returns the job to `queued` and increments `attempts`. No manual cleanup, no stranded rows.
- **Batch size:** 6 assets by default, capped at 10.
- **Idempotency:** unique index on `(asset_id, analyzer, prompt_version, facet_dict_version)`. Re-submitting an identical key with an identical payload is a no-op; with a different payload and status `pending`, it replaces.
- **Ordering:** oldest `queued` first, then by asset kind priority `font_specimen > pdf_page > image > website_screenshot`. Font specimens are the cheapest signal and the Phase 0 demo pair.
- **Self-check tool:** `next_batch` returns `pending_total`, so the agent knows when to stop.

---

## 4. Asset context passed to the agent

Per job, and nothing else:

```json
{
  "job_id": "job_01J...",
  "asset_id": "ast_01J...",
  "kind": "font_specimen",
  "thumb_path": "C:/.../.fovica/tmp/batch_7f3/ast_01J.jpg",
  "facts": {
    "family": "Bodoni Moda",
    "width_class": 5,
    "weight_class": 700,
    "has_variable_axes": false
  },
  "text_excerpt": "First 1500 characters of extracted PDF or page text, if any",
  "source": { "host": "example.com", "collection": "/type-specimens" }
}
```

Rules: thumbnails are 768px long edge, JPEG q80, EXIF stripped, neutral filenames. No absolute library paths, no local usernames, no file sizes, no EXIF, no other assets from the library.

---

## 5. Payload schema (v1)

```json
{
  "schema_version": "1.0",
  "facet_dict_version": "2026-11-15.1",
  "asset_id": "ast_01J...",
  "abstain": false,
  "abstain_reasons": [],
  "summary": "Max 240 characters. What this is as design evidence, in plain words.",
  "facets": {
    "medium":           { "value": "editorial", "confidence": 0.93, "evidence": "Two-column text block with folio and running head." },
    "role":             { "value": "spread", "confidence": 0.81, "evidence": "Facing pages visible, no browser chrome." },
    "typography_class": { "value": "serif_didone", "confidence": 0.77, "evidence": "Hairline serifs, vertical stress, high stroke contrast." },
    "typography_width": { "value": "normal", "confidence": 0.55, "evidence": "Set width looks standard against the measure." },
    "typography_weight":{ "value": "regular", "confidence": 0.88, "evidence": "Text weight, not display weight." },
    "layout":           { "value": "grid", "confidence": 0.72, "evidence": "Consistent baseline and column edges across both pages." },
    "color":            { "value": "limited_palette", "confidence": 0.9, "evidence": "Black, warm off-white, one red accent." },
    "style":            { "value": null, "confidence": null, "evidence": null },
    "era":              { "value": "2010_now", "confidence": 0.4, "evidence": "Contemporary revival setting; no period artefacts." }
  },
  "technique": [
    { "value": "halftone", "confidence": 0.68, "evidence": "Regular dot screen visible in the image plate at 100%." }
  ],
  "subject": { "value": "typography", "confidence": 0.86, "evidence": "Type is the subject, image is subordinate." },
  "uncertain": ["typography_width", "era"],
  "notes": "Optional free text. Never indexed as a facet."
}
```

**Facets and cardinality:**

| Facet | Cardinality | Values |
|---|---|---|
| `medium` | one | editorial, poster, book_cover, packaging, website, app_ui, type_specimen, logo, photograph, illustration, signage, print_ad, other |
| `role` | one | hero, display, body, caption, navigation, cover, spread, detail, full_bleed, other |
| `typography_class` | one | serif_didone, serif_garalde, serif_transitional, serif_slab, sans_grotesque, sans_neo_grotesque, sans_geometric, sans_humanist, script, blackletter, monospace, display_decorative, none, unknown |
| `typography_width` | one | compressed, condensed, normal, extended, wide, unknown |
| `typography_weight` | one | light, regular, medium, bold, black, unknown |
| `layout` | one | grid, modular_grid, asymmetric, centered, full_bleed, dense, minimal, collage, layered, unknown |
| `color` | one | monochrome, duotone, limited_palette, neon, pastel, earth, high_contrast, muted, vivid |
| `style` | one | swiss, bauhaus, art_deco, constructivist, postmodern, memphis, grunge, y2k, brutalist, editorial_minimal, retro_futurist, none |
| `era` | one | pre_1900, 1900_1945, 1945_1970, 1970_1990, 1990_2010, 2010_now, unknown |
| `subject` | one | people, product, architecture, nature, typography, abstract, none |
| `technique` | up to 3 | dithering_ordered, dithering_error_diffusion, halftone, grain, screen_print, risograph, photocopy, collage, cutout, double_exposure, glitch, pixel_art, vector_flat, render_3d, none, unknown |
| (no facet) | one | `summary` free text, max 240 chars |

**Value semantics.** `null` means "not assessed or not applicable". `unknown` means "assessed, cannot tell". Only `unknown` counts against the enrichment completeness metric.

**Vocabulary is closed.** A value outside the table is a `vocabulary_violation` and rejects the **entire** payload for that asset — never a partial accept. The dictionary is versioned; bumping it marks prior enrichment `stale` rather than deleting it.

---

## 6. Rules the prompt enforces

1. Choose from the vocabulary. Never invent a value, never compound two values.
2. Every value carries `evidence` — a visible feature, not a vibe. "Feels modern" is invalid.
3. Confidence below 0.5 requires the facet in `uncertain`. Be willing to use `unknown`.
4. `abstain: true` when the thumbnail is unreadable, mostly text-crop, or a blank page. Abstaining is a correct answer, not a failure.
5. Never name a typeface family, designer, client, country or exact year.
6. One JSON object, no prose outside it.
7. `summary` must be written the way a designer would search: include the medium, the technique if present, and the dominant visual move.

---

## 7. Validation and promotion

Three gates, in order:

1. **Structural** — JSON Schema, `schema_version` and `facet_dict_version` must match the running build.
2. **Vocabulary** — every value is in the dictionary for its facet; cardinality respected; evidence present and ≤140 chars; `summary` ≤240 chars.
3. **Conflict** — a fact beats a hypothesis. `OS/2.usWidthClass` overrides `typography_width`; embedded license overrides nothing (agent has no license opinion) but a font's declared weight overrides `typography_weight`. Conflicts are written to `conflict` with both values and the fact wins silently; the asset detail screen shows the disagreement.

On success the payload becomes `hypothesis` rows with `status = pending`. Promotion to an association that clustering can read requires: `confidence ≥ 0.55`, no `vocabulary_violation`, not rejected by the user, and no unresolved conflict on that facet.

**Repair:** invalid JSON gets one repair prompt containing the validator errors. Still invalid → store `raw_output`, mark `parse_failed`, leave the job `failed`. Never loop.

**Rejection memory:** `correction(asset_id, facet, value, verdict)` is consulted at promotion time. A rejected pair is never promoted again, even if a later run rediscover it.

---

## 8. Provenance

Every run stores: `job_id`, `asset_id`, `model`, `agent`, `prompt_version`, `schema_version`, `facet_dict_version`, `raw_json`, `status`, `latency_ms`, `created_at`. The agent's model is whatever the user configured — Fovica does not choose it, and the UI shows it as "enriched by <model>" so a library enriched by two models is visibly mixed.

Cache key: `sha256(asset_sha256 + analyzer + model + prompt_version + facet_dict_version + context_hash)`. A hit re-uses the stored result and skips the job.

---

## 9. Budget, rate limits and failure

- Batch size and daily asset cap are settings; default 60 assets/day.
- `429` or timeout → the agent stops calling `next_batch`; leased jobs expire naturally. Nothing in Fovica retries on the agent's behalf.
- `fail_job` with `reason` in {`unreadable`, `unsupported`, `too_large`, `model_refused`, `other`}.
- Three failed attempts → `failed_permanent`, surfaced in Review as "couldn't read this".
- No silent drops. Every queued asset ends in `done`, `failed_permanent`, or `enriched_abstain`.

---

## 10. OpenCode agent definition

Suggested `.opencode/agents/fovica-analyst.md` in the user's config, not shipped in the app:

```md
---
description: Labels one batch of Fovica assets against a closed facet vocabulary.
mode: primary
steps: 4
permissions:
  - action: "*"
    resource: "*"
    effect: deny
---

You label visual design references for a personal library.

Call fovica_next_batch. For every job, look at the thumbnail and return one
payload per asset matching schema v1.0. Then call fovica_submit_result with the
whole batch. Repeat until pending_total is 0, then stop.

Rules:
- Use only the vocabulary values supplied with each job.
- Never identify a typeface family, designer, client, country or exact year.
- Every facet value needs concrete visual evidence.
- Abstain rather than guess. Abstaining is a correct answer.
- Return no prose, only the tool calls and the JSON payloads.
```

`steps: 4` allows a batch, a repair, and a re-read. Tools are denied by default because the only tools that matter are the Fovica ones; if the harness denies MCP calls too, allow `fovica_*` explicitly.

---

## 11. Cost of the loop, honestly

120 assets ÷ 6 per batch = 20 batches. Each batch is one image-heavy turn plus a JSON reply. Expect **20–40 minutes of agent time** for the full Phase 0 corpus, more if repairs are needed. That is why the eval corpus is enriched **60 assets first** — enough to run every Phase 0 query — and the other 60 after the gate.

---

## 12. Explicitly out of scope for v1

- Agent-proposed vocabulary (closed list only; proposals are Phase 1).
- Multi-model voting or consensus.
- Agent access to the full library, notes, or other assets.
- Balancing `next_batch` across sources for diversity.
- Any write path from the agent into `fact`, `asset`, or `source`.
