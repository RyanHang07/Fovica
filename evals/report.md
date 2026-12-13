# Fovica eval — map and answer gate

- Run: 2026-12-13 14:53
- Database: `C:\Users\ryanh\AppData\Roaming\com.fovica.app\fovica.db` (copy; the development library is untouched)
- Corpus tags: `C:\Users\ryanh\Documents\GitHub\fovica\corpus\manifest.jsonl`
- Assets: 120 · CLIP vectors: 40
- Sidecar queries ran with `use_embeddings=false`: the route only adds a
  similarity annotation today and does not reorder evidence. The app engine
  never used embeddings, so both sides are scored on the same signals.

## Gate

| metric | result | pass |
|---|---|---|
| mean `first_good_rank` | 1.00 (n=11) | yes |
| `state_correct` | 12/12 | yes |
| `field_stable` | 12/12 | yes |
| `dead_end` | 0 | yes |
| client parity | 12/12 | yes |
| layout unchanged | yes | yes |

**PASS**

## Queries

| # | query | expected | actual | rank | stable | dead end | parity | first good |
|---:|---|---|---|---:|---|---|---|---|
| 1 | dithering | thin | thin | 1 | yes | no | yes | Parrot NES realistic example dithered.png |
| 2 | red | emerging | emerging | 1 | yes | no | yes | Man of Sorrows |
| 3 | wide font | thin | thin | 1 | yes | no | yes | Anek Latin |
| 4 | halftone | emerging | emerging | 1 | yes | no | yes | Street Advertising |
| 5 | website heroes | thin | thin | 1 | yes | no | yes | Astral |
| 6 | editorial spreads | strong | strong | 1 | yes | no | yes | The Century Illustrated Monthly Magazine — page 49 |
| 7 | didone | strong | strong | 1 | yes | no | yes | Abril Fatface |
| 8 | grotesque | thin | thin | 1 | yes | no | yes | Anybody |
| 9 | didone editorial | strong | strong | 1 | yes | no | yes | The Century Illustrated Monthly Magazine — page 137 |
| 10 | didone poster | thin-conjunction | thin-conjunction | 1 | yes | no | yes | Man of Sorrows |
| 11 | editorial | strong | strong | 1 | yes | no | yes | The Century Illustrated Monthly Magazine — page 49 |
| 12 | diagonal gradient mesh | nothing | nothing | — | yes | no | yes | — |

## Reading the metrics

- `first_good_rank` is the 1-based position of the first evidence row
  carrying a `demo_tags` label for the query; 99 means none of the six
  evidence rows carried it. Queries labelled `nothing` have no good
  row and are excluded from the mean.
- `state_correct` compares the sidecar grade bucket with the committed
  expectation in `evals/labels.json`.
- `field_stable` asks the same query twice and compares grade, member
  set, evidence order, near misses and winner region, and checks the
  persisted layout digest did not change.
- `dead_end` is true only when the response has no evidence, no lit
  members and no near misses. A `nothing` card with nearest references
  is not a dead end.
- Parity compares the sidecar route with `app/src/lib/query.ts` on the
  same asset rows: grade, member ids, evidence order, near misses,
  winner region and counts.
