# Design sourcing — plan

**Status:** Phase 0 built 2026-12-16; no gallery collector is enabled yet.
**Goal:** fill the local Fovica library with real interface design references
so the map and the query engine have a corpus worth exploring, without turning
Fovica into a scraper of other people's products.

## 1. The one rule

**Discover at the gallery, capture the original site.**

Awwwards, Httpster, Recent, Land-book and the rest are *indexes*. Their
screenshots are compressed, often dated, usually owned by them, and carry no
fonts, palette or DOM. The design evidence lives on the site itself, and that is
already what `sidecar/fovica/ingest/url.py` records: viewport PNG at 1440×900, a
three-screen page crop, title/meta/canonical, computed `h1` style, palette and
dHash.

So the pipeline never stores a gallery thumbnail as an asset. It stores a row of
provenance pointing at the gallery listing, then captures the live site.

Three consequences:

- Gallery terms still govern how you read their index. Several (Land-book, Lapa,
  Minimal) bar automated collection of the listings themselves, not just of
  images, so those stay a human shortlist while harvested platforms run through
  `sourcing/allowlist.json` (decision 2).
- A gallery's terms are not a licence to the captured site. Each target site's
  own robots.txt and terms are checked at capture time and recorded.
- The library holds real, current design: type, colour, layout, density.

## 2. Source posture

Checked at plan time; verify the current terms before automating any of these.

| Source | What it gives | Automation posture (checked Dec 2026) | Default |
|---|---|---|---|
| **Awwwards** | Award winners, honourable mentions, site of the day; designer/studio credits | Terms reviewed 2026-12-17: no scraping clause, reuse needs permission (links only). robots allows `/websites/` page 1 only; query URLs blocked. No crawl-delay | Enabled: cards, page 1, 30 links, 5 s |
| **Mobbin** | App and web screen flows, patterns | Subscription. API/MCP exists for personal/internal research, but terms forbid turning content into a standalone repository or dataset | Skip (decision 7) |
| **Recent** (formerly Godly) | Curated "astronaut" sites, strong motion/3D | No terms page as of 2026-12-17; robots allows generic crawlers (`use=reference`, `ai-train=no`). External link lives on each `/i/` detail page; strip `?ref=` | Enabled: detail pages, 20 links, 5 s |
| **Land-book** | Landing-page gallery, filterable by style | ToS bars bots, crawlers and scrapers (page is Cloudflare-protected; verify in a browser) | Manual |
| **Lapa Ninja** | Free landing-page gallery + paid packs | Policy bars scraping, bulk download and redistribution; packs are licensed, not for re-hosting | Manual |
| **SiteInspire** | Editorially curated web design | No terms page as of 2026-12-17; robots allows `/websites` and `/websites/page/N` for generic crawlers, blocks Scrapy and AI bots by name. Outbound links carry `?ref=siteinspire` | Enabled: links, 50 links, 5 s |
| **Httpster** | Curated site list, genre tags | No terms page as of 2026-12-17; robots unreadable on review, verified 404 on 2026-12-18. Outbound `Visit` links carry `?ref=httpster.net`; skip Mobbin ad | Enabled: links, pages 1–3, 50 links, 5 s |
| **Hoverstat.es** | Alternative/interactive web design, curated since 2012 | No terms page as of 2026-12-17; only a privacy policy. robots.txt returns 404 (no rules). Archive cards pair an internal feature page with the target site link | Enabled: cards, archive page (72 cards), 5 s |
| **Best Website Gallery** | Hand-picked websites since 2008, SOTD + creator/country | No terms page as of 2026-12-17; only a legal notice and privacy policy. robots allows all except /cpresources/, /vendor/, /cache/. Outbound target links on /sites article cards | Enabled: cards, page 1 (35 links), 5 s |
| **Minimal Gallery** | Minimal/portfolio sites | Legal page permits personal viewing and bookmarking only; bars scraping and bulk downloading | Manual |
| **Refero** | Product UI screens, flows | Subscription. API/MCP for personal/internal research; terms forbid building a repository/dataset from it | Read-only index |
| **Dribbble** | Shots, some with live links | API v2 exists (OAuth, 60/min, 1,440/day), but its terms bar scraping, copying and storing Dribbble data, and the API exposes no reliable live-site URL | Skip for capture; manual only |
| **Behance** | Projects | Public API is unavailable/retired (Adobe cites a migration); no partner programme | Manual |
| **Are.na** | Channels, blocks, moodboards | API v3, 30 guest / 120 free reads per minute. Docs and terms bar automated crawling, systematic download and bulk harvesting; ask before bulk research | Manual or tiny opt-in search; per-block licence |
| **CSSDA / FWA / Webflow showcase** | More award lists | CSSDA terms bar copying content/data without permission; FWA terms body was script-rendered/unreadable on 2026-12-17; no public API confirmed | Manual, optional |

Two corrections to the obvious reading:

- **"No API" is not "allowed to script."** Land-book, Lapa and Minimal all
  explicitly bar automated collection. Their listings are for a human to read.
- **Paid access is not a data licence.** Mobbin and Refero allow API/MCP use
  for personal research but forbid making their content a standalone dataset.
  That is exactly what a sourcing pipeline would do, so they stay indexes.
- **robots.txt is not permission.** It governs crawling etiquette, not
  copyright or contract. A disallowed path is skipped; an allowed path is still
  a third-party capture held for local study only.
- **The harvester runs on the table, not around it.** Decision 2 chose a
  scripted harvest, so each collector is enabled per platform in
  `sourcing/allowlist.json` only after that platform's terms are read and the
  finding recorded. The `Default` column above is the starting allowlist:
  `manual` platforms have no collector, and enabling one is a terms review, not
  a code change. The 2026-12-17 review enabled Awwwards, Recent, SiteInspire
  and Httpster; CSSDA and FWA are manual-only; Land-book, Lapa and Minimal stay
  off because their terms bar automated collection outright. Where a
  gallery allows reads but not bulk collection (Are.na), the collector caps its
  own request rate and volume below the stated limit.


## 3. Provenance model

**Schema.** This was the gap in 0006; migration 0007 now adds it: `asset_sources`
gains `platform`, `listing_url`, `listing_title`, `credit`, `award`,
`discovered_by` and `discovered_at`, and `assets` gains `rights`,
`version_hash`, `supersedes`, `superseded_by`, `retired_at` and `capture_meta`.
`POST /ingest/urls` takes rich targets and still accepts `{paths, kind}`.
Provenance is **one row per listing**, so the same capture can be found on
Awwwards and Httpster; the platform filter is multi-valued as a result.

```json
{
  "key": "web/awwwards/2026-12-15/lusion",
  "kind": "website_screenshot",
  "source_url": "https://lusion.co/",
  "captured_at": "2026-12-15T18:40:12Z",
  "sources": [
    {
      "platform": "awwwards",
      "listing_url": "https://www.awwwards.com/sites/lusion",
      "listing_title": "Lusion",
      "credit": "Lusion",
      "award": "Site of the Day",
      "discovered_by": "manual",
      "discovered_at": "2026-12-15"
    }
  ],
  "capture": {
    "tool": "fovica.ingest.url",
    "version": "1",
    "viewport": { "width": 1440, "height": 900 },
    "pages_captured": 3,
    "canonical_url": "https://lusion.co/",
    "robots": { "checked_at": "…", "allowed": true, "rule": "User-agent: *" },
    "terms_basis": "target-site: no automated-access clause found; local study only",
    "rights": "third-party-site"
  },
  "facts": { "…": "measured, unchanged" },
  "demo_tags": ["webgl", "motion"]
}
```

Rules:

- At least one source row is mandatory; a capture with no discovery trail is
  rejected by the importer.
- `canonical_url` is known only after load. The hash covers the pre-flight URL
  (redirects resolved, tracking stripped); the canonical is recorded alongside
  it and used to merge later, not to gate the first insert.
- `rights` separates `open-licence` (the existing corpus) from
  `third-party-site` (captures). Queries, the detail view and export filter on
  it.
- A re-capture of the same URL hashes identically, so today's pre-check would
  call it a duplicate. `supersedes` needs an explicit re-capture flag and a
  version hash over capture content and time, not over the URL.

## 4. Pipeline

### Phase 0 — plumbing (before any bulk capture)

1. **Robots gate.** `ingest/robots.py` checks each origin's `robots.txt`
   (200/401/403/404/410/5xx/network), honours `Allow`/`Disallow` with query
   strings, `*` wildcards and `$` anchors (longest match, Allow wins ties), and
   reports `Crawl-delay`, and refuses with a recorded reason. A single capture
   may override with `override_reason`, which is stored in `capture_meta`.
2. **Dedupe that survives canonical URLs.** `normalize_url` lowercases the host,
   strips tracking params and the fragment, drops the default port and sorts the
   query. Pre-flight dedupe uses that key; after load the canonical is resolved
   and normalised, and a redirect/canonical match merges into the known capture.
   A re-capture is an explicit flag and gets a version hash over the capture
   content and time.
3. **One worker, per-domain throttle.** `ingest/throttle.py` spaces requests
   per host: a site's `Crawl-delay` wins, otherwise 2 s. `ingest_urls` waits
   before each capture and before a redirect's robots re-check; the harvester
   spaces its own listing reads and detail-page reads. One worker, no
   cross-host parallelism, one Chromium context per capture. *(Built
   2026-12-16; detail-page reads added 2026-12-18.)*
4. **Queue file.** `sourcing/queue.jsonl`, one row per candidate:
   `{url, platform, listing_url, listing_title, credit, award, tags_hint,
   priority, discovered_by, discovered_at, terms_basis}`. Append-only and
   deduped on the importer's normalised URL; `sourcing/queue-state.json` keeps
   `pending|captured|failed|skipped` per row (no entry means pending).
   Captured and skipped rows are not retried; failed rows are. *(Built
   2026-12-16.)*
5. **Harvester, allowlist-gated.** `fovica/sourcing/harvest.py` (run as
   `python sourcing/harvest.py`) reads `sourcing/allowlist.json` and appends
   listing links to the queue. Each entry declares the platform's terms
   finding, its delay and explicit link rules: `links` mode needs a
   `target_pattern`; `cards` mode needs `card_pattern` plus `listing_pattern`
   so every row keeps a listing URL, with optional title/credit/award patterns;
   `detail` mode needs `detail_pattern` plus `target_pattern`, then checks
   robots, throttles and fetches each detail page to read its external link.
   An optional `extra_listing_urls` list adds later listing pages on the same
   host; each page gets its own robots check, throttle wait and listing URL,
   and rows are deduped globally against `max_links`. An enabled platform
   without a recorded `terms_checked_at`, a finding or its link rules fails
   validation. `--dry-run` previews and `--check` validates without network.
   Output is links only: no gallery image, no gallery text beyond the title,
   credit and award already in the queue row. The harvester never captures.
   *(Built 2026-12-16; `detail` mode and `extra_listing_urls` added 2026-12-18.
   Terms reviewed 2026-12-17: Awwwards, Recent, SiteInspire and Httpster
   enabled; Awwwards and Recent selectors verified in the live DOM 2026-12-18;
   CSSDA and FWA are manual-only; Land-book, Lapa and Minimal have no
   collector.)*
6. **Backup.** `sourcing/backup.py` copies the real DB with SQLite's online
   backup API into `sourcing/backups/<UTC stamp>/`, writes a library index and
   `meta.json`, and verifies the copy with `PRAGMA integrity_check`. The first
   run wrote `sourcing/backups/20261216-033552` (60 assets, 60 embedded, 120
   library files, 7.9 MB); `--check` verifies the live DB without copying.
   Bulk writes go through the sidecar, never by editing SQLite directly.
   *(Built 2026-12-16.)*
7. **Embeddings for URL capture.** `ingest_urls` now embeds the viewport and
   refuses the insert when `embed_image` returns `None`, so URL captures are
   never quietly absent from similarity and query.

**Acceptance:** five known URLs import with a full provenance block and an
embedding; one robots-disallowed URL is refused with a reason; the same URL
twice imports once; a tracking-param variant imports once; a re-capture creates
a superseding row.

**Status, 2026-12-16.** Phase 0 items 1–7 are built. `ingest/robots.py` checks
per-origin robots with an injectable fetcher (200/401/403/404/410/5xx/network,
`Crawl-delay` reported); `ingest/url.py` normalises the pre-flight URL and records
the post-load canonical; `library.ingest_urls` merges pre-flight, canonical and
post-redirect duplicates, demands an embedding, and writes `rights`,
`version_hash`, `supersedes`/`superseded_by` and `capture_meta`.
`ingest/throttle.py` spaces per-host requests (`Crawl-delay` wins, 2 s default).
The API takes rich targets and keeps `{paths}`. Migration 0007 is applied.

The sourcing scripts are in `sourcing/`: `harvest.py` (allowlist-gated, links
only), `capture.py` (posts grouped targets to the sidecar and records
`captured|failed|skipped` per row), `backup.py` (DB snapshot plus library
index) and `README.md`. `sourcing/allowlist.json` records the 2026-12-17 terms
review: Awwwards (cards, page 1 only, 30 links, 5 s), Hoverstat (cards, archive
page, 72 cards, 5 s), Best Website Gallery (cards, page 1, 35 links, 5 s),
Recent (detail pages, 20 links, 5 s), SiteInspire and Httpster (links mode, 50
links, 5 s) are enabled; Httpster adds `/page/2/` and `/page/3/` via
`extra_listing_urls`; CSSDA and FWA are manual-only. SiteInspire/Httpster rules
skip internal and Mobbin links and rely on outbound `?ref=` markers; Awwwards,
Recent, Hoverstat and Best Website Gallery selectors were verified against the
live DOM on 2026-12-18. Enabling a platform is still a terms review plus link
rules, not a code change. The pre-bulk backup is
`sourcing/backups/20261216-033552`.

A live smoke capture of `https://example.com` into a throwaway DB produced one
embedded asset with a full provenance block, and the repeat import came back as
a duplicate. `sidecar/tests/test_sourcing.py` proves the capture outcomes with
fake capture, policy and embedding and covers the throttle;
`sidecar/tests/test_harvest.py` covers the gate, extraction (cards, links and
detail modes), queue/state, the capture bridge and the backup. The full
sidecar suite is 121 passing. The custom robots matcher keeps query rules
(`Disallow: /websites/?` blocks `?page=2` but allows `/websites/`) and
wildcard/anchor rules intact.

A direct capture with no `terms_basis` records `DEFAULT_TERMS_BASIS`, which
states that terms were not separately reviewed. Harvested targets record
`HARVEST_TERMS_BASIS`, which says the same and names the gallery as the
discovery route.

### Phase 1 — first 50

- Run the harvester against the first two allowlisted platforms, review the
  queue diff by hand, and drop anything that is a template, a login wall or a
  reskin. The harvest proposes; you still pick.
- Weight the picks toward the facets the map already understands (typography,
  density, palette, layout).
- **Before bulk capture:** prove the field at 500. Build a throwaway 500-node
  library from the existing corpus and duplicates, then re-run the perf and map
  gates against it. Decision 6 commits to 500, so packing, label collision and
  edge selection have to be settled here rather than after the corpus grows.
- Capture, review, tag. Tags can come from the existing MCP enrichment loop or
  from a small hand pass; do not let model tags be the only labels.
- Run the 12 labelled queries plus 5 new ones and check that answers still read
  honestly.

**Acceptance:** 50 captures, 0 duplicates, 0 missing embeddings, and no
capture-critical failure (document non-2xx, navigation timeout, missing
viewport or embedding). Analytics, consent-manager and third-party embed errors
are logged, not blocking: live sites produce them routinely. The map renders at
50 nodes and every labelled query still returns something.

**Status, 2026-12-18 — decision 6 proof met.** The synthetic 500-node library
(`audit/synthetic.py`, 500 assets / 500 embedded / 500 layout rows) passed the
map and performance gates before any bulk capture:
`audit/artifacts/2026-12-18_01-26-13/scale-500.json` (nearest pair 12.9 px,
0 pairs under 8/10 px, 3D min gap 31.18 with 0 pairs under 30, purity 0.986,
centroid 0.992, 120 library edges covering 240 nodes across all six regions,
label 0 dot hits, 470/470 region-tier thumbnails ready, 0 errors) and
`audit/artifacts/2026-12-18_01-25-59/run.json` (500 nodes at 952.8 ms, p95 ≤
8.4 ms across idle/orbit/zoom/hover/select/query, 0 errors). Sidecar layout v3
and the scene edge/label/view-plane changes are recorded in
`docs/audit/2026-12-18-500-node/README.md`. Camera, clarity, interaction,
startup, read-surfaces and memory re-ran green at 500; matrix logs seven
pre-existing layout findings with 0 errors. The 2026-12-17 terms review
enabled Awwwards, Recent, SiteInspire and Httpster (CSSDA and FWA manual-only),
with Awwwards and Recent selectors checked against the live DOM. The first live
harvest appended 73 links (Awwwards 30, Httpster 23, Recent 20; SiteInspire
skipped on 429); the capture run added 72 targets (Awwwards 30, Httpster 22,
Recent 20) to the live DB (132 assets, all embedded) and left 1 failed on
unreadable robots (`patrickmason.studio`). A second harvest using Httpster's
pages 1–3 appended 27 more links (queue now 100: Awwwards 30, Httpster 50,
Recent 20); the capture run added 22 more assets (154 assets, all embedded,
94 harvest rows: Awwwards 30, Httpster 44, Recent 20). Six Httpster targets
remain failed on unreadable robots/network (`patrickmason.studio`,
`www.c23studio.io`, `mnmll.ist`, `manraydiary.xyz`, `uno.app`) or the
decompression-bomb guard (`www.eclipse.builders`). SiteInspire was still 429
on a cautious probe. Hoverstat.es was added from the same 2026-12-17 review
(no terms page, robots 404, cards selectors DOM-verified 2026-12-18) and
harvested 49 new links (queue now 149: Awwwards 30, Httpster 50, Recent 20,
Hoverstat 49); capture added 48 assets plus 1 duplicate (`wip.llc` redirected
to Oliver Du Puy), with 0 failures. Live DB is 202 assets, all embedded, 143
third-party harvest rows. The six earlier non-capturable Httpster rows were
marked skipped with recorded reasons (5 dead DNS/TLS robots, 1 decompression
bomb). To reach the 250 checkpoint, Hoverstat's cap was raised from 50 to its
72 static cards (+22 links) and Best Website Gallery was added (page 1, 35
links, after backup `sourcing/backups/20261218-024552` with 202 assets); a
48-target capture run reached **250 assets / 250 embedded** with 0 duplicates
and 0 failures. Queue is 206 (Awwwards 30, Httpster 50, Recent 20, Hoverstat
71, Best Website 35), state marks 191 captured, 6 skipped and 9 pending
(Hoverstat), and harvest rows are 191 (Hoverstat 62, Httpster 44, Best Website
35, Awwwards 30, Recent 20).

### Phase 2 — scale to 500

- Add 10–20 per week in total, not per platform: across twelve sources the
  plan's original rate was 120–240 hand-picked links a week before tagging,
  which nobody sustains.
- 200 is a checkpoint, not a stop: re-run the labelled queries and the perf
  gates, and fix what fails before continuing to 500. Decision 6 already
  front-loaded the 500-node layout work into Phase 1, so this should be a
  check, not a surprise.
- Watch: layout recompute time, thumbnail load, hover cost, edge budget. The
  field caps edges at 120, so the 500-node target needs either a higher budget
  or a selection strategy that keeps 120 on screen.
- Split the corpus by provenance in Settings so the map can be read per source
  when it gets dense. Provenance is multi-valued, so the filter is too.

### Phase 3 — refresh

- Quarterly re-capture of the top 100 (sites change and die).
- A re-capture is a new row carrying `supersedes` and a version hash over
  capture content and time, since the URL hash is identical by design. The old
  row stays in the database and is hidden from the map and queries by default;
  a "show history" toggle reads the chain for before/after comparison.
- Broken/404 sites are marked `retired`, not deleted, so the map keeps its shape
  and the provenance trail survives.

## 5. Volume and cost

| Item | Per site | 500 sites | 1,000 sites |
|---|---:|---:|---:|
| Viewport PNG (1440×900) | 0.4–1.2 MB | ~0.4 GB | ~0.8 GB |
| 3-screen PNG crop | 1–3 MB | ~1.0 GB | ~2.0 GB |
| Thumbnail WebP | 60–150 KB | ~50 MB | ~100 MB |
| CLIP embedding | 2 KB | 1 MB | 2 MB |

Store both the viewport and the page crop as WebP q85 and the two image rows
fall to roughly 0.4 GB per 1,000. Converting only the crop leaves about 1 GB per
1,000, which is what the original estimate assumed. Capture is ~8–15 s/site with
throttling, so 100 sites is 20–25 minutes single-threaded; embeddings add
~20–40 ms each after the model loads.

## 6. Legal and ethics checklist

- [ ] No login-walled, paywalled or `noindex` capture.
- [ ] `robots.txt` honoured; `Crawl-delay` honoured.
- [ ] Target site's own terms checked and recorded as `capture.terms_basis`;
      robots.txt is not a copyright licence and does not settle this.
- [ ] Robots-disallowed sites are skipped by default. A user-initiated
      single capture is allowed only through an explicit override that records
      why; there is no bulk bypass.
- [ ] Gallery terms read before any script touches the gallery, including the
      listing pages; each collector maps to a `terms_checked_at` entry in
      `sourcing/allowlist.json`, and rate/volume stay under the stated limits.
- [ ] No gallery image stored, re-hosted or used as a thumbnail.
- [ ] `listing_url` and credit kept for every third-party capture.
- [ ] Captures are local-only; Fovica has no upload, sync or sharing.
- [ ] A hard no-export guard exists: packaging and backup exclude
      `rights: third-party-site` unless the owner opts in, and the default is
      exclude.
- [ ] Takedown: deleting an asset removes its files, facts, embeddings, edges
      and any queue row; document the one-command path.
- [ ] Screenshots carry `rights: third-party-site`, so an export can exclude
      them.

## 7. What this does not do

- It does not scrape Mobbin, Refero or any subscription library.
- It does not build a public gallery or share captures.
- It does not use gallery screenshots as design evidence.
- It does not relax the CLIP requirement or add a fallback path.

## 8. Open decisions

Ask in this order; each answer changes the schema or the legal posture, not just
the wording.

| # | Decision | Options | Recommendation | What it changes |
|---|---|---|---|---|
| 1 | **Capture basis** — on what grounds may a third-party site be captured? | A. local personal study only, with target-site terms recorded; B. only sites whose robots and terms clearly allow it; C. open-licence or owned sites only | A | Whether the corpus is "any public site" or an allowlist, and whether the export guard and robots-override are needed |
| 2 | **Discovery** — how do candidates arrive? | A. hand-curated `sourcing/queue.jsonl`; B. queue plus a "capture current tab" trigger; C. small Are.na API search; D. scripted gallery harvest | A now, B next | A needs only an importer; B adds a local capture trigger; C/D add auth, rate limits and a terms review |
| 3 | **Provenance shape** — how do listings relate to captures? | A. one asset per capture, many source rows; B. one asset per listing; C. one platform per asset | A | A needs the migration and multi-valued filters; B inflates duplicates; C loses provenance |
| 4 | **Refresh and retire** — what happens when a site changes or dies? | A. new row with `supersedes`, old rows hidden by default; B. replace in place; C. no versioning | A | A needs a content/version hash and map/query filters; B keeps the map clean but loses comparison; C is cheapest and contradicts the goal |
| 5 | **Scope** — what gets captured? | A. desktop web at 1440×900; B. plus a fixed mobile viewport; C. plus native app screens from Mobbin/Refero | A | B doubles assets per site; C needs a new path and collides with gallery terms |
| 6 | **Ceiling** — how big does the corpus go? | A. stage 120 → 200 → 500, stop at the first failing gate; B. commit to 500 now; C. cap at 150–200 | A | A protects query quality and map legibility; B front-loads layout risk; C weakens the dense-corpus test |
| 7 | **Paid access** — any gallery subscription? | A. free sources only; B. subscribe for manual browsing only; C. use a gallery API/MCP for discovery | A | A avoids credentials and terms risk; B costs money with no pipeline change; C needs written permission because the terms bar building a dataset |

### Answers

| # | Answer | Consequence |
|---|---|---|
| 1 | **A — local personal study only** (2026-12-16) | The corpus may capture any public site. `capture.terms_basis` is mandatory on every capture, the no-export guard is required, and the robots override stays single-capture with a recorded reason. Fovica must never gain upload, sync or sharing, because that would remove the basis the whole corpus rests on. |
| 2 | **D — scripted gallery harvest** (2026-12-16) | A harvester collects *listing links* from galleries into the queue; captures still happen at the target site. Because D was the option with the most terms risk, the harvester runs only against a per-platform allowlist in `sourcing/allowlist.json`, and a collector is enabled only after its platform's terms have been read and recorded. Land-book, Lapa and Minimal bar automated listing collection on their face, so they start disabled. The allowlist, not the code, is the gate. |
| 3 | **A — one asset, many source rows** (2026-12-16) | §3 stands as written: provenance is one row per listing, so `platform` is multi-valued on an asset and the filter matches any of them. Needs the `asset_sources` migration and a `sources[]` array in the manifest and ingest payload. A capture with no source row is rejected, which keeps the harvest trail complete. |
| 4 | **A — supersede, hide old by default** (2026-12-16) | A re-capture is a new asset row with `supersedes`; the old row is excluded from the map and from queries unless "show history" is on. Requires a content+time version hash (a URL hash cannot distinguish a redesign), a `superseded_by` index for the filter, and a dead-site path that marks a capture `retired` rather than deleting it. |
| 5 | **A — desktop web only** (2026-12-16) | One capture per site at 1440×900, one `kind` (`website_screenshot`), so node density and embeddings stay comparable and the existing `capture_url` path is reused unchanged. Mobile web and native screens are out of scope; the provenance schema keeps `viewport` so a second viewport could be added later without a rewrite. |
| 6 | **B — commit to 500** (2026-12-16) | Target 500 and treat layout, label density and the edge budget as work to do *before* the corpus gets there, not a reaction to a failure. The 200 node gate stays as a checkpoint but no longer decides whether to continue. This accepts the known risk: the field has only been validated at 120 nodes. Node packing, label collision and edge selection above 120 become Phase 1 work, and the perf baseline is re-measured against a synthetic 500-node library before the first bulk capture. |
| 7 | **A — free sources only** (2026-12-16) | No gallery subscription, no API key, no credential storage. The allowlisted collectors are Awwwards, Recent, SiteInspire, Httpster and CSSDA/FWA readers where terms permit; Mobbin, Refero and Dribbble drop out of the plan entirely rather than lingering as "read-only" options. If a paid source is ever added it needs a fresh decision, because its terms bar dataset-building. |

All seven are decided. The pipeline above now reflects them; the remaining work
is the Phase 0 build.
