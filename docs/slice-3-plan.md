# Slice 3 Plan — Move clustering + query engine into the Python sidecar

**Status:** Implemented in the sidecar (2026-12-09). The Python engine lives in
`sidecar/fovica/cluster/engine.py` and is consumed through `/api/v1/query`;
`app/src/lib/query.ts` remains the immediate/local fallback. This file is the
original port plan; verified gaps and follow-up slices are in
[current-state.md](current-state.md).  
**Scope:** `app/src/lib/query.ts` (`buildClusterResult`, `parseQuery`) becomes a sidecar-owned service. `MapState` consumes it asynchronously and keeps `query.ts` as a dev fallback.  
**Primary inputs:** `app/src/lib/query.ts`, `app/src/state/MapState.tsx`, `app/src/types.ts`, `docs/build-plan.md` (S4/S5), `schema/facet-dictionary.json`.

---

## 0. Non-goals

- No change to the five grade strings or their thresholds.
- No rewrite of the algorithm beyond a faithful port (parity first; build-plan S4 refinements are a follow-up slice).
- No removal of `query.ts`; it remains the offline/dev fallback and the source of golden expected outputs.
- No DB migration beyond what is needed to read assets/facts/regions; sidecar may seed from mock data in dev.

---

## 1. Python port of the query engine

### 1.1 Module layout (new)

```
sidecar/fovica/
  cluster/
    query_parse.py      # normalise, words, parseQuery
    cluster.py          # buildClusterResult orchestration
    scoring.py          # gradeFor, scoreFor, confidenceFor
    chips.py            # facetChipsFor, valueDf
    near_miss.py        # makeNearMisses
    regions.py          # regionAffinity
  api/
    query.py            # FastAPI router
  models/
    query.py            # Pydantic request/response models (mirror types.ts)
  data/
    dictionary.py       # load schema/facet-dictionary.json + ALIASES
```

### 1.2 Ported algorithm (preserve exactly)

Source of truth for parity: `app/src/lib/query.ts`. Port these functions with identical control flow:

1. `normalise` (lowercase, strip apostrophes, non-alphanumerics → space, `NORMALISE_MAP`, filter empties).
2. `words` (length > 1, not in `STOPWORDS`).
3. `phraseInQuery` (padded substring).
4. `parseQuery`:
   - aliases sorted by phrase length descending;
   - facet values sorted by label length descending, trying normalised label and normalised value;
   - `claim` dedups by facet;
   - `matchedWords` includes slot label/value words and all alias phrases;
   - `unknown` = words not matched.
5. `buildClusterResult` branches:
   - `nothing` (empty/forced/no matches);
   - no slots (text-only pool);
   - slots present (region ranking, conjunction, cluster assembly, near misses).
6. Helpers: `slotMatches`, `slotMatchCount`, `summaryHits`, `originKey`, `uniqueOrigins`, `uniqueSources`, `uniqueById`, `labelList`, `definitionFor`, `gradeFor`, `scoreFor`, `confidenceFor`, `facetChipsFor`, `valueDf`, `regionAffinity`, `makeNearMisses`.

### 1.3 Data structures

Pydantic models (mirror `app/src/types.ts`):

- `FacetName` = `Literal[...]` (9 values).
- `FacetSlot { facet, value, label }`.
- `FacetChip(FacetSlot) { count, df }`.
- `EvidenceItem { assetId, reason, crop? }`.
- `Alternative { id, name, score, count, reason }`.
- `NearMiss { assetId, label, reason, actual }`.
- `ClusterStats { references, origins, sources }`.
- `ClusterResult` exactly as in `types.ts` (including `nearestValues?`).
- `Asset` as in `types.ts` (facets `dict[FacetName, list[str]]`).

Internal working structures:

```python
@dataclass
class ParsedQuery:
    normalised: str
    slots: list[FacetSlot]
    unknown: list[str]

@dataclass
class RegionTally:
    region: RegionDef
    any: list[Asset]
    tight: list[Asset]
    count: int
```

- `DICTIONARY`: computed per request corpus (`valueDf(assets)`), not a module global, so sidecar results track the actual library.
- `FACET_DEFS`: loaded from `schema/facet-dictionary.json` (values + labels + aliases) **or** supplied by client. Open question §6.1.
- `ALIASES`: loaded from the dictionary’s per-value `aliases` plus the hard-coded `ALIASES` list in `query.ts` (which includes cross-facet phrases such as `wide → type_style=extended`). Keep both; dictionary aliases first, then legacy aliases.

### 1.4 Concurrency / execution model

- FastAPI endpoint is `def` (sync) so Starlette runs it in a threadpool; numpy/loops do not block the event loop.
- No global mutable state except the loaded dictionary and an LRU cache (see §4.3).

### 1.5 Performance targets

For a 120-asset library (Phase 0 gate corpus):

| Operation | Target (p95) |
|---|---|
| `parseQuery` | < 5 ms |
| `buildClusterResult` (no cache) | < 25 ms |
| `buildClusterResult` (cache hit) | < 2 ms |
| Edge matrix recompute (120 assets) | < 5 ms |
| `/query` end-to-end (localhost) | < 60 ms |
| Sidecar RSS | < 80 MB |

Scaling targets (Phase 1, 2,000 assets): query < 100 ms, edge matrix < 200 ms. If exceeded, move to sparse top-8 edge lists and sqlite-vec (already in debt ledger).

---

## 2. API contract for the query endpoint

### 2.1 Transport

- Base: `http://127.0.0.1:{port}` (loopback only).
- Auth: `Authorization: Bearer {token}` (per-launch token from `runtime.json`).
- Content-Type: `application/json; charset=utf-8`.

### 2.2 Endpoints

#### `GET /health`

```ts
interface HealthResponse {
  status: 'ok' | 'degraded'
  version: string            // sidecar build version
  dictionaryVersion: string   // e.g. "2026-11-15.2"
  assetCount: number
  uptimeMs: number
}
```

#### `POST /query`

Request:

```ts
interface QueryRequest {
  query: string
  /** Optional subset; if omitted, sidecar uses all assets. */
  assetIds?: string[]
  /** Optional server-side facet filter (same semantics as client matchesFacets). */
  filters?: Record<string, string[]>
  /** Include recomputed edges for the matched subset. Default false. */
  includeEdges?: boolean
  /** Max evidence items. Default 6. */
  evidenceLimit?: number
}
```

Response:

```ts
interface QueryResponse {
  result: ClusterResult
  edges?: Edge[]              // present only if includeEdges
  meta: {
    queryHash: string         // sha256 of normalised inputs
    cacheHit: boolean
    computedMs: number
    assetCount: number
    source: 'sidecar'
    dictionaryVersion: string
  }
}
```

#### `POST /edges` (recompute)

Request:

```ts
interface EdgesRequest {
  assetIds?: string[]        // subset; default all
  /** Minimum likeness threshold. Default 0.55. */
  threshold?: number
}
```

Response:

```ts
interface EdgesResponse {
  edges: Edge[]
  meta: { computedMs: number; pairCount: number; edgeCount: number }
}
```

#### `GET /edges/{sourceId}/{targetId}/explain`

Response: `EdgeExplanation` (§3.2).

### 2.3 Error model

```ts
interface ApiError {
  error: {
    code:
      | 'INVALID_QUERY'
      | 'UNKNOWN_ASSET'
      | 'DICTIONARY_MISMATCH'
      | 'SIDECAR_BUSY'
      | 'SIDECAR_UNAVAILABLE'
    message: string
    details?: unknown
  }
}
```

HTTP statuses: 400 (invalid), 404 (unknown asset), 409 (dictionary mismatch), 503 (busy/unavailable). Client treats any non-2xx as fallback-eligible.

---

## 3. Edge recomputation

### 3.1 Algorithm

Port `app/src/data/mock.ts` edge generation into `sidecar/fovica/cluster/edges.py`:

1. `sharedTraitList(a, b)` → traits where both assets share `facet:value`, weight `1 / log2(df + 1.5)`, sorted desc.
2. `facetJaccard(a, b)` over all facets.
3. Within-region: for each asset, top-3 neighbours by `jaccard + shared.length * 0.015`; add edge.
4. Cross-region bridges: best other-region asset sharing ≥1 rare trait (`df <= 4`), score ≥ 0.38; cap 360 total edges.
5. Edge fields:
   - `a = min(0.96, 0.44 + jaccard * 0.4 + rareRatio * 0.16)` (current mock formula), where `rareRatio = min(1, rareCount / 3)`.
   - `kind = 'trait'` if `rareRatio > 0.32 && jaccard < 0.55` else `'likeness'`.
   - `traits = sharedTraitList(...).slice(0, 2)`.

**Open question §6.2:** build-plan §5 proposes `a = 0.65·cosine + 0.35·traits` with a 0.55 draw threshold. The current mock uses jaccard + rarity. Recommend porting the mock formula first for pixel/visual parity, then migrating to the build-plan formula in a separate slice with an eval gate. Do not mix both in this slice.

### 3.2 Edge-explanation payload

Add to `app/src/types.ts` (type additions, no removals):

```ts
export interface EdgeExplanation {
  edgeId: string
  source: string
  target: string
  a: number
  kind: Edge['kind']
  /** Component score feeding `a` (jaccard today; cosine in a later slice). */
  likeness: number
  /** Rarity-weighted shared-trait score feeding `a`. */
  traitsScore: number
  sharedTraits: Trait[]
  formula: string   // "a = 0.44 + 0.40×jaccard 0.62 + 0.16×rare 0.33 = 0.73"
  explanation: string
}
```

Optionally extend `Edge` with `likeness?`, `traitsScore?`, `explanation?` so the canvas tooltip can render without a second fetch. Recommendation: keep `Edge` slim and fetch `EdgeExplanation` on click (avoids inflating every edge payload); cache by `edgeId`.

### 3.3 Recompute triggers

- On asset ingest / fact promotion / correction: mark edge cache dirty; recompute lazily on next `/edges` or `/query?includeEdges`.
- Client re-fetches edges after a query result changes `winnerRegion` only if the map’s edge set is stale (compare `meta.computedMs` / `ETag`).

---

## 4. Client integration

### 4.1 New client module: `app/src/lib/api.ts`

```ts
export interface ApiClient {
  health(): Promise<HealthResponse>
  query(req: QueryRequest, signal?: AbortSignal): Promise<QueryResponse>
  edges(req: EdgesRequest, signal?: AbortSignal): Promise<EdgesResponse>
  explainEdge(source: string, target: string, signal?: AbortSignal): Promise<EdgeExplanation>
}
```

- Base URL/token resolution:
  - Dev: `import.meta.env.VITE_FOVICA_API_URL` (default `http://127.0.0.1:8765`) and `VITE_FOVICA_API_TOKEN`.
  - Tauri: read `{appDataDir}/runtime.json` (port + token) via Tauri FS; retry until present.
- 5 s timeout on `/query`, 10 s on `/edges`; AbortController per call.

### 4.2 `MapState` changes

Current:

```ts
useEffect(() => {
  if (!query.trim()) { setResult(null); return }
  setResult(buildClusterResult(query, visibleAssets))
}, [query, facetKey])
```

New:

- Add state:
  ```ts
  queryStatus: 'idle' | 'loading' | 'success' | 'error' | 'fallback'
  queryError: string | null
  querySource: 'sidecar' | 'local'
  ```
- Add `retryQuery()` callback.
- Add in-flight dedup + LRU cache in a `useRef`:
  - key = `sha256(query.trim() + '::' + sorted(visibleAssetIds).join(',') + '::' + facetKey)`.
  - cache size 100; store `{ result, edges?, at }`.
  - in-flight `Map<string, Promise<QueryResponse>>`.
- Effect becomes async with a request counter (`requestIdRef`) to discard stale responses:
  1. If `!query.trim()`: clear result, status idle.
  2. status loading; keep previous result for continuity.
  3. cache hit → apply, status success, source cache.
  4. else health check (cached for 30 s) → if unavailable, fallback.
  5. call `api.query({ query, assetIds: visibleAssets.map(a=>a.id), filters: selectedFacets })`.
  6. On success: apply result, cache it, status success, source sidecar.
  7. On failure: apply `buildClusterResult(query, visibleAssets)`, status fallback, source local, store error message.
- `runQuery` unchanged (sets query). `clearQuery` clears cache entry? No — keep cache.
- Expose `queryStatus`, `queryError`, `querySource`, `retryQuery` in context (update `MapStateValue`).

### 4.3 `MapCanvas` changes

- Add `queryResult?: ClusterResult | null` to `MapCanvasProps`.
- `lensPlan` useMemo:
  - if `queryResult` provided, use it;
  - else fall back to `buildClusterResult(trimmed, assets)` (dev/no-sidecar).
- `App.tsx` passes `queryResult={result}`.
- This removes the duplicate client-side computation in production while preserving standalone MapCanvas usage/tests.

### 4.4 Loading/error UI

- `ClusterCard` accepts `status` and `error` props:
  - loading: skeleton over evidence grid, disable runner-up footer? Keep previous card visible with 0.6 opacity spinner in header.
  - error: banner “Query service unavailable — using local engine” + Retry button.
  - fallback: small badge “local (dev fallback)”.
- `SearchBar` submit shows spinner if status loading and query non-empty.

### 4.5 Caching strategy (summary)

| Layer | Key | TTL | Invalidation |
|---|---|---|---|
| Client LRU | query + visible asset ids + facets | session | manual clear / facet change creates new key |
| In-flight dedup | same as above | request lifetime | resolves/rejects |
| Sidecar `cluster_cache` | `query_hash` (sha256 inputs) | 24 h | asset/fact/correction changes; dictionary version bump |

---

## 5. Five-state grading preservation

The five states and their exact trigger conditions must be byte-identical to `query.ts`:

| State | Trigger (port verbatim) |
|---|---|
| `strong` | `references >= 3 && origins >= 3` (and not conjunction) |
| `emerging` | `references >= 3 && origins >= 2` |
| `thin` | `references < 3` slot path, or no-slot path with fewer origins |
| `thin-conjunction` | `slots.length > 1 && allSlotMatches.length < 2` |
| `nothing` | empty query, `unknown.length >= 2 && slots.length <= 1`, no slots and no text matches, or slots present but no asset matches any slot |

Preservation mechanics:

1. Golden-file tests: run all 12 eval queries through both `buildClusterResult` (TS) and the Python port; diff normalised JSON (floats rounded to 6 decimals). Must be identical.
2. Unit tests covering each state with synthetic 5–10 asset fixtures.
3. `grade`, `score`, `confidence`, `stats` for `thin-conjunction` must have `references: 0, origins: 0, sources: 0` (current behaviour).
4. Enum values are lowercase hyphenated strings; do not introduce `thin_conjunction` or `Nothing`.

---

## 6. Risks and open questions

### 6.1 Dictionary source (open)
`query.ts` uses `FACET_DEFS` from `app/src/data/mock.ts` (synthetic labels) and a hard-coded `ALIASES` list. The sidecar should use `schema/facet-dictionary.json`, which has richer aliases and `query_expansions`. These two sources disagree on alias coverage (e.g. dictionary has `print ad`, `flyer`; query.ts does not).  
**Question:** Do we (a) port the hard-coded lists verbatim for parity, or (b) switch to the schema dictionary now and accept changed query results?  
Recommendation: (a) for this slice, then (b) in a follow-up with golden updates and an eval run.

### 6.2 Edge formula (open)
See §3.1. Mock formula vs build-plan cosine formula.  
**Question:** Is visual parity with the current prototype required, or is this the moment to adopt the build-plan formula?  
Recommendation: parity first.

### 6.3 Asset source of truth (open)
The sidecar is meant to read from SQLite (S1), but S1 may not be complete.  
**Question:** Should Slice 3 ship a dev-mode sidecar that seeds assets from an exported `mock_assets.json`, or block until S1?  
Recommendation: ship a `--dev-mock` flag loading a committed snapshot of `MOCK_ASSETS` so frontend and sidecar stay in sync; remove when S1 lands.

### 6.4 Conjunction generality (open)
Current code hard-codes the conjunction heuristic (`slots.length > 1 && allSlotMatches.length < 2`) rather than the build-plan’s named `Didone × editorial` pair.  
**Question:** Keep the generic heuristic or special-case the one pair per build-plan?  
Recommendation: keep generic heuristic for parity; revisit in S4.

### 6.5 Facet filters (open)
`MapState` filters assets client-side (`matchesFacets`). If the sidecar owns assets, filters should move server-side.  
**Question:** Send `assetIds` (current approach, minimal change) or `filters` (cleaner, but duplicates filter logic)?  
Recommendation: send both; sidecar prefers `assetIds` when present.

### 6.6 Performance risk
Python pure-Python loops over 2,000 assets may exceed targets. Mitigation: use list comprehensions / `numpy` for `slotMatchCount` and edge jaccard; profile before optimising; keep brute force (debt ledger says acceptable to ~5k).

### 6.7 Failure modes
- Sidecar not running → fallback to `query.ts`; badge shown; no crash.
- Partial response / timeout → abort, fallback, log to console + `queryError`.
- Dictionary version mismatch → 409; client clears cache and retries once, then fallback.
- Stale in-flight response → discarded via request counter; no state corruption.

### 6.8 Testing plan
- Python: `pytest` parity tests comparing to committed golden JSON from TS.
- Contract: validate `/query` responses against a JSON Schema generated from `types.ts` (via `ts-json-schema-generator`).
- Client: integration test with a mocked sidecar (MSW) covering success, timeout, 503, cache hit, stale-response discard.
- Eval: re-run 12 eval queries against sidecar; require identical grades to TS baseline.

---

## 7. Suggested implementation order (for the later slice)

1. Add Pydantic models + `/health`.
2. Port `parseQuery` + unit tests against TS golden.
3. Port `buildClusterResult` + golden comparison.
4. Add `/query` with cache.
5. Port edges + `/edges` + explain endpoint.
6. Add `api.ts` client.
7. Wire `MapState` async + fallback + cache.
8. Wire `MapCanvas` `queryResult` prop.
9. Add loading/error UI in `ClusterCard`/`SearchBar`.
10. Run eval harness; record parity report.

---

## 8. Acceptance criteria

- All 12 eval queries return identical grades from sidecar and local `query.ts`.
- `MapState` uses sidecar when available and falls back without user-visible failure when it is not.
- Edge click shows an `EdgeExplanation` with formula and shared traits.
- No regression in the five-state rendering (ClusterCard fixtures still pass).
- Performance targets in §1.5 met on a 120-asset corpus.
