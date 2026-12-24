# Evals

The 12-query gate. It copies the real database, starts the real sidecar against
the copy, asks every query twice, runs the app's own engine over the same rows,
and writes [`report.md`](report.md).

Nothing here writes to the development library. The copy lives in `.work/`
(gitignored) and is refreshed on every run.

## Run

From the repository root, with the sidecar dependencies installed:

```powershell
python evals/run.py
```

Useful flags:

```powershell
python evals/run.py --db C:\path\to\fovica.db
python evals/run.py --no-check          # write report, exit 0 even on failure
python evals/run.py --workspace D:\tmp\fovica-eval
```

The script exits `0` only when every gate line passes.

## What it measures

| Metric | Meaning |
|---|---|
| `first_good_rank` | 1-based position of the first evidence row carrying a `demo_tags` label (`goodTagsAny`) or a labelled facet (`goodFacetsAny`) for the query; 99 if absent. Queries labelled `nothing` are excluded from the mean. |
| `state_correct` | The sidecar grade bucket matches `labels.json`. |
| `field_stable` | The same query twice returns the same grade, member set, evidence order, near misses and winner region, and the persisted layout digest does not change. |
| `dead_end` | True only when the response has no evidence, no lit members and no near misses. A `nothing` card with nearest references is not a dead end. |
| parity | The sidecar route and `app/src/lib/query.ts` agree on grade, member ids, evidence order, near misses, winner region and counts. |
| layout unchanged | The layout digest is identical before and after the run. |

Gate thresholds: mean rank ≤ 3.0, state correct ≥ 10/12, stable 12/12, no dead
ends, parity 12/12. Parity is stricter than the original plan because the app's
client engine and the sidecar route must not drift.

## Labels

[`labels.json`](labels.json) is the committed expectation table. Labels come
from the corpus `demo_tags` and the coverage table in `corpus/README.md`, and
for captured sites from deterministic facets derived from measured facts
(palette LAB/share, computed H1 style, capture kind). They are not tuned to the
current answer ordering.

`first_good_rank` is measured against evidence, not the full lit set, because
the answer card shows six evidence rows. That is the row a reader sees first.

## Data notes

- Queries run with `use_embeddings=false`. The sidecar warms CLIP in the
  background and only annotates similarity once ready; it never reorders
  evidence, and the app engine never used CLIP, so both sides are scored on the
  same signals. Disabling embeddings also avoids downloading a CLIP text model
  during the gate.
- Seed rows store `local/corpus` sources. Both engines recover the host from
  `sources[0].uri` and keep an Internet Archive item id as its own publication,
  so four publications count as four origins instead of one.
- The real library has 250 CLIP image vectors (one per live asset); captured
  sites derive their facets at startup/ingest with provenance facts.
- The timed human pass in the build plan is still manual and is not part of
  this script.

## Files

- `run.py` — orchestrator: copy, sidecar, queries, app engine, report.
- `client_query.ts` — adapter that calls `app/src/lib/query.ts` through `tsx`.
- `labels.json` — the 12 queries, expected grade, and good-tag rule.
- `report.md` — latest result, overwritten by each run.
- `.work/` — database copy and intermediate JSON (ignored).
