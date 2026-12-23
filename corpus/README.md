# Corpus — Phase 0

60 open-licence web references for the Fovica map and the 12-query gate.

| Kind | Count | Source | Licence |
|---|---:|---|---|
| Font specimen | 40 | Google Fonts font files, rendered locally | SIL OFL 1.1 (39), Apache 2.0 (1) |
| Website screenshot | 20 | HTML5 UP template demos | CC BY 3.0 |

Every file has one row in [`manifest.jsonl`](manifest.jsonl). Binary files live
in `corpus/files/` and are gitignored; the manifest, source list and build
scripts are committed.

**Scope, 2026-12-16.** The image and PDF stages were retired: 40 public-domain
artworks and 20 scanned periodical pages left the corpus so the map is a design
reference library (real interfaces plus type) rather than a general image
collection. Their build code, source rows and cached metadata are gone too. The
same change removed those 60 assets from the live library; the removed binaries
are in a temp quarantine, not the repo.

## Run

```powershell
python -m pip install requests pillow fonttools playwright
python corpus/build.py             # both stages
python corpus/build.py --stage fonts
python corpus/build.py --force     # re-download and re-render
python corpus/verify.py
```

The URL stage uses Playwright. It finds an existing Chromium under
`%LOCALAPPDATA%\ms-playwright` or `~/.cache/ms-playwright`, and otherwise uses
Playwright's default browser. The Met Museum search endpoint is not used: it was
retired on 2026-10-01.

## Manifest row

```json
{
  "key": "url/editorial",
  "id": "ast_…",
  "path": "corpus/files/urls/editorial/01-viewport.png",
  "kind": "website_screenshot",
  "source_url": "https://html5up.net/editorial",
  "creator": "HTML5 UP (AJ)",
  "license": "Creative Commons Attribution 3.0 (CC BY 3.0)",
  "collected_at": "2026-11-15T…Z",
  "notes": "Viewport capture at 1440×900 · Editorial by HTML5 UP",
  "title": "Editorial",
  "sha256": "…",
  "facts": { "page_title": "…", "canonical": "…", "viewport": "1440x900", "…": "…" },
  "demo_tags": ["website_hero", "editorial"]
}
```

`facts` holds deterministic evidence only. Font families, designers, weights,
widths, axes and glyph counts come from the font file. Website capture facts are
the page title, meta, computed H1 style and viewport. Nothing in `facts` is a
vision-model assertion.

Font specimens set a variable font's axes before rendering. This is why
`wdth 125` appears on the wide grotesques and why the specimen's rendered width
is recorded separately from the file's default `OS/2.usWidthClass`.

## Demo-pair coverage

`python corpus/verify.py` checks this.

**Wide grotesque × website hero — 6 wide font specimens plus 20 website hero
captures, 2 origins.** The fonts are Archivo, Roboto Flex, Encode Sans, Saira,
Anybody and Anek Latin, all rendered at their maximum width axis. The websites
are 20 HTML5 UP demos.

## Query coverage, by hand

| Query | Strongest route in this corpus |
|---|---|
| `wide font` | six wide-axis specimens |
| `website heroes` | 20 HTML5 UP captures |
| `didone` | eight Didone specimens |
| `grotesque` | twelve grotesque/geometric/humanist specimens; web captures |
| `sans` | sixteen sans specimens across five classes |
| `editorial` | web captures tagged editorial |
| `diagonal gradient mesh` | expected **nothing yet**; no reference is tagged with that combination |

## Known limitations

- This is a seed set, not a survey. It is deliberately narrow now: two open
  sources, one viewport per site.
- The 20 website captures are one viewport each (1440×900), not full-page
  scrolls. The full-page crawl belongs to S2, and the design-sourcing plan
  (`docs/design-sourcing.md`) is how the corpus grows beyond these templates.
- Removing the image and PDF stages also removed the corpus's strongest
  technique examples (halftone, dithering, letterpress). Those queries are now
  thin until real interface captures land.
- No hand-labelled gold set is here yet. The 20-asset gold set is the next
  corpus task before enrichment calibration.
- Every search and grade threshold remains uncalibrated until the 12 labelled
  queries run against this corpus.

## Attribution

- Google Fonts, SIL OFL 1.1 or Apache 2.0. The exact family and file are in
  `sources.json` and the rendered specimen facts.
- HTML5 UP by AJ, CC BY 3.0. Source URLs and licence URL are in each screenshot
  row.
