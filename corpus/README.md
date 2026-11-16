# Corpus — Phase 0

120 open-licence references for the first Fovica map and the 12-query gate.

| Kind | Count | Source | Licence |
|---|---:|---|---|
| Image | 40 | Art Institute of Chicago (35) + Wikimedia Commons (5) | Public domain, CC BY-SA 4.0, CC0 |
| Font specimen | 40 | Google Fonts font files, rendered locally | SIL OFL 1.1 (39), Apache 2.0 (1) |
| PDF page | 20 | Internet Archive scans of four 19th-century periodicals | Public domain |
| Website screenshot | 20 | HTML5 UP template demos | CC BY 3.0 |

Every file has one row in [`manifest.jsonl`](manifest.jsonl). Binary files live in `corpus/files/` and are gitignored; the manifest, source lists, cached source metadata and build scripts are committed.

## Run

```powershell
python -m pip install requests pillow fonttools pypdfium2 playwright
python corpus/build.py             # all four stages
python corpus/build.py --stage fonts
python corpus/build.py --force     # re-download and re-render
python corpus/verify.py
```

The URL stage uses Playwright. It finds an existing Chromium under `%LOCALAPPDATA%\ms-playwright` or `~/.cache/ms-playwright`, and otherwise uses Playwright's default browser. AIC's IIIF service refuses requests above 100% of the source image; the fetcher reads `info.json` first and never upscales. The Metropolitan Museum search endpoint is not used: it was retired on 2026-10-01.

## Manifest row

```json
{
  "key": "pdf/century_1870/p273",
  "id": "ast_…",
  "path": "corpus/files/pdfs/pages/century_1870_p273.jpg",
  "kind": "pdf_page",
  "source_url": "https://archive.org/details/centuryillustra00projgoog",
  "creator": "The Century Company",
  "license": "Public domain",
  "collected_at": "2026-11-15T…Z",
  "notes": "PDF page 273 of 944 · The Century Illustrated Monthly Magazine, 1870 · …",
  "title": "The Century Illustrated Monthly Magazine — page 273",
  "sha256": "…",
  "facts": { "publication": "…", "page_number": 273, "dpi": 150, "…": "…" },
  "demo_tags": ["editorial", "didone_editorial"]
}
```

`facts` holds deterministic evidence only. Font families, designers, weights, widths, axes and glyph counts come from the font file. PDF page numbers and geometry come from `pypdfium2`. Artwork titles and artist strings come from AIC's catalogue. Website capture facts are the page title, meta, computed H1 style and viewport. Nothing in `facts` is a vision-model assertion.

Font specimens set a variable font's axes before rendering. This is why `wdth 7` appears on the wide grotesques and why the specimen's rendered width is recorded separately from the file's default `OS/2.usWidthClass`.

## Demo-pair coverage

`python corpus/verify.py` checks these.

**Didone × editorial — 11 assets, 4 publications.**

| Publication | Pages |
|---|---|
| The Century Illustrated Monthly Magazine | 137, 233, 273, 313 |
| The Poster | 31, 39 |
| Harper's Weekly | 4, 12, 16 |
| Harper's New Monthly Magazine | 2, 24 |

**Halftone × poster — 2 assets, 2 origins?** Both are Wikimedia Commons files, but from two independent institutions: the Library of Congress / Ethel Reed *Boston Sunday Herald* poster and the public-domain *Psycho* one-sheet. The macro halftone screen and AIC *Street Advertising* photograph supply the technique side of the query.

**Wide grotesque × website hero — 6 wide font specimens plus 20 website hero captures.** The fonts are Archivo, Roboto Flex, Encode Sans, Saira, Anybody and Anek Latin, all rendered at their maximum width axis. The websites are 20 HTML5 UP demos.

## Query coverage, by hand

| Query | Strongest route in this corpus |
|---|---|
| `dithering` | *Parrot NES* dither study; thin on purpose |
| `red` | AIC posters and textiles; *Boston Herald*; *Psycho* |
| `wide font` | six wide-axis specimens |
| `halftone` | halftone screen macro; *Boston Herald*; *Psycho*; *Street Advertising* |
| `website heroes` | 20 HTML5 UP captures |
| `editorial spreads` | 20 periodical pages |
| `didone` | eight Didone specimens; periodical mastheads and heads |
| `grotesque` | ten grotesque/geometric/humanist specimens; web captures |
| `didone editorial` | the tagged PDF pages above |
| `didone poster` | expected **thin conjunction**; no single reference is tagged as both |
| `editorial` | 20 periodical pages |
| `diagonal gradient mesh` | expected **nothing yet**; no reference is tagged with that combination |

## Known limitations

- This is a seed set, not a survey. It leans 1880s–1900s European poster and periodical design because that is where the open, high-quality material is.
- The *didone × editorial* evidence is real, but the periodical pages are mostly text. That is honest: Didone gets used for mastheads, running heads and editorial titles, not for full-page display.
- The *dithering* and *halftone* process examples are deliberately few. Query 1 should produce a thin card, not a fake cluster.
- The 20 website captures are one viewport each (1440×900), not full-page scrolls. The full-page crawl belongs to S2.
- No hand-labelled gold set is here yet. The 20-asset gold set is the next corpus task before enrichment calibration.
- Every search and grade threshold remains uncalibrated until the 12 labelled queries run against this corpus.

## Attribution

- Art Institute of Chicago, public-domain collection, `artic.edu`.
- Wikimedia Commons contributors. The two CC BY-SA files are the halftone screen macro by Dmitry Makeev and *Carteles en riso* by Alequihdez. *Parrot NES* is CC0 by Cubby Crazes. *Boston Sunday Herald* and *Psycho* are marked public domain on Commons, with source records in `sources/commons_metadata.json`.
- Internet Archive, public-domain periodical scans. Item identifiers are in `sources.json`.
- Google Fonts, SIL OFL 1.1 or Apache 2.0. The exact family and file are in `sources.json` and the rendered specimen facts.
- HTML5 UP by AJ, CC BY 3.0. Source URLs and licence URL are in each screenshot row.
