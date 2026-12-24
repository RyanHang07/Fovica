# Sourcing scripts

Three small tools around the Phase 0 pipeline in
[`docs/design-sourcing.md`](../docs/design-sourcing.md): harvest listing
*links*, review them, capture the target sites, and back up first.

**Discover at the gallery, capture the original site.** No script here stores
a gallery image or uses a gallery screenshot as evidence.

## The gate

`sourcing/allowlist.json` is the gate, not the code. A collector runs only
when its platform entry has:

- `enabled: true`,
- a recorded `terms_checked_at` (`YYYY-MM-DD`),
- a `terms_finding` that says what the terms review concluded,
- explicit link rules (`mode: "links"` needs `target_pattern`; `mode: "cards"`
  needs `card_pattern` and `listing_pattern`; `mode: "detail"` needs
  `detail_pattern` and `target_pattern`). Optional `extra_listing_urls` adds
  same-host listing pages; each is robots-checked, throttled, and deduped
  against the global `max_links` cap.

New collectors ship disabled, with `terms_checked_at: null`. Enabling one is a
terms review plus a link-rule edit, not a code change. After the 2026-12-17
review, all six reviewed collectors are enabled: Awwwards (cards, page 1 only,
30 links), Hoverstat (cards, archive page, 72 cards), Best Website Gallery
(cards, page 1, 35 links), Recent (detail pages, 20 links), SiteInspire and
Httpster (links mode, 50 links), all 5 s delay. Awwwards, Recent, Hoverstat and
Best Website Gallery selectors were verified in the live DOM on 2026-12-18;
SiteInspire and Httpster rules follow page text and still need a DOM check
before a bulk run. CSSDA, FWA, Land-book, Lapa Ninja and Minimal Gallery are
manual-only because their terms bar collection or could not be read. Mobbin,
Refero and Dribbble are absent by decision 7. A1 Gallery is manual-only: its
terms bar bulk-downloading the gallery or keeping its data as a dataset.

`python sourcing/harvest.py --check` validates the file and prints each
platform's gate without touching the network.

## Workflow

1. **Back up first.**
   `python sourcing/backup.py` copies the real database with SQLite's online
   backup API into `sourcing/backups/<UTC timestamp>/` and writes
   `library-index.json` plus `meta.json`. `python sourcing/backup.py --check`
   verifies the live DB without copying. Screenshots are not copied; the index
   says which files belong to the snapshot.
2. **Harvest links.** `python sourcing/harvest.py --dry-run` shows what a run
   would append; `python sourcing/harvest.py` appends new URLs to
   `sourcing/queue.jsonl`. Reruns are cheap: the queue dedupes on the same
   normalised URL the importer uses, so a tracking-parameter variant is the
   same row.
3. **Review the queue diff by hand.** Drop templates, login walls and reskins.
   `python sourcing/capture.py --skip <url>` records the rejection in
   `queue-state.json` without capturing anything.
4. **Capture through the sidecar.** Start the desktop app (or the sidecar
   directly), then:

   ```powershell
   $env:FOVICA_API = "http://127.0.0.1:<port>"
   $env:FOVICA_TOKEN = "<token from the app>"
   python sourcing/capture.py --dry-run
   python sourcing/capture.py --limit 5
   ```

   The sidecar does the browser capture, robots check, CLIP embedding and
   database write. This bridge only posts grouped targets to
   `POST /api/v1/ingest/urls` and writes the outcome per row.

`queue-state.json` is local run data (git-ignored). A row with no entry is
`pending`; `captured` and `skipped` rows are not retried, `failed` rows are
retried on the next run.

## Queue rows

`queue.jsonl` is append-only, one JSON object per line:

```json
{
  "url": "https://lusion.co/",
  "platform": "awwwards",
  "listing_url": "https://www.awwwards.com/sites/lusion",
  "listing_title": "Lusion",
  "credit": "Lusion Studio",
  "award": "Site of the Day",
  "tags_hint": ["awards"],
  "priority": 1,
  "discovered_by": "harvest",
  "discovered_at": "2026-12-16",
  "terms_basis": "gallery-listed public site; target-site terms not separately reviewed; local personal study only"
}
```

Hand-written rows are allowed: omit `platform` and it becomes `manual`. One
URL can be queued from several platforms; `build_targets` groups them into one
ingest target with one `sources` entry per listing, which is how `platform`
ends up multi-valued on the asset.

## Capture behaviour worth knowing

- Robots: a disallowed or unreadable `robots.txt` refuses the capture and the
  failure is recorded. There is no automatic override; a single capture can
  override through the API with `override_reason`, and the reason is stored in
  `capture_meta`.
- Throttle: one worker. A site's `Crawl-delay` wins; otherwise 2 s per host.
  The harvester also spaces its own listing reads and detail-page reads (5 s
  per platform by default), and reads only the allowlisted pages: Httpster
  lists `/`, `/page/2/` and `/page/3/` in `extra_listing_urls`, Hoverstat
  reads one static archive page (its Load more button is not followed), and
  Best Website Gallery reads only page 1 of `/sites`. A `detail`
  collector checks robots and fetches each detail page before taking its
  external link; Recent's listing is `/websites` and each `/i/...` page costs
  one fetch.
- Embedding: a capture whose viewport will not embed is not stored.
- Provenance: every capture keeps its listing URL, title, credit and award;
  rights are `third-party-site`.
- No export: these captures are for local study only. The no-export guard is
  tracked in the plan's legal checklist, and nothing here uploads or shares.

## Restore a backup

Stop the app, then copy `sourcing/backups/<stamp>/fovica.db` over
`%APPDATA%\com.fovica.app\fovica.db` (or point `FOVICA_DB` at the copy and
start with a throwaway library). Use `library-index.json` to check which
library files belong to the snapshot; the library itself is not in the backup.

## Common failures

- `error: no allowlist at …`: run from the repository root, or pass
  `--allowlist`.
- `enabled without terms_checked_at`: by design. Record the review first.
- `sidecar not reachable`: the app is not running, or `FOVICA_API` points at
  the wrong port.
- `sidecar rejected the token`: copy the token the app printed at launch into
  `FOVICA_TOKEN`.
- TLS errors on a Windows Python: the scripts use `certifi` through
  `fovica.http`; reinstall dependencies with
  `pip install -e sidecar` if it is missing.
