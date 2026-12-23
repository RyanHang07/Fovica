# Fovica eval — map and answer gate

- Run: 2026-12-19 11:41
- Database: `audit\.work\fovica.db` (copy; the development library is untouched)
- Corpus tags: `C:\Users\ryanh\Documents\GitHub\fovica\corpus\manifest.jsonl`
- Assets: 250 · CLIP vectors: 250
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
| 1 | didone | thin | thin | 1 | yes | no | yes | Abril Fatface |
| 2 | wide font | thin | thin | 1 | yes | no | yes | Anek Latin |
| 3 | grotesque | thin | thin | 1 | yes | no | yes | Anybody |
| 4 | website heroes | strong | strong | 1 | yes | no | yes | Astral |
| 5 | didone poster | thin-conjunction | thin-conjunction | 1 | yes | no | yes | Abril Fatface |
| 6 | website | strong | strong | 1 | yes | no | yes | Astral |
| 7 | red | strong | strong | 1 | yes | no | yes | Production visibility for teams that ship fast › Interfere |
| 8 | monochrome | strong | strong | 1 | yes | no | yes | Quynh Cao (Zizi) - Folio |
| 9 | condensed | strong | strong | 1 | yes | no | yes | Yogi Suria — Design Engineer |
| 10 | bold | strong | strong | 1 | yes | no | yes | Quynh Cao (Zizi) - Folio |
| 11 | neutral | strong | strong | 1 | yes | no | yes | Quynh Cao (Zizi) - Folio |
| 12 | diagonal gradient mesh | nothing | nothing | — | yes | no | yes | — |

## Reading the metrics

- `first_good_rank` is the 1-based position of the first evidence row
  carrying a labelled `demo_tags` value or a labelled derived facet
  for the query; 99 means none of the six evidence rows carried it.
  Queries labelled `nothing` have no good row and are excluded from
  the mean.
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
