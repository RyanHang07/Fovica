"""Assets endpoints."""
import os
import json
import mimetypes
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from ..db.connection import write_lock

router = APIRouter()

# Some Windows Python installs do not map .webp, which would send thumbnails
# as application/octet-stream.
mimetypes.add_type("image/webp", ".webp")

# Plain image tags fetch thumbnails without an Origin header, and Starlette
# before 1.7 answers those without Vary: Origin. The browser then reuses that
# cached copy for the map's CORS fetch, which fails. Setting Vary here keeps
# the two requests apart whatever Starlette is installed. Thumbnail files are
# named by content hash, so an hour of reuse is safe.
THUMBNAIL_HEADERS = {"Vary": "Origin", "Cache-Control": "private, max-age=3600"}


@router.get("/assets")
def list_assets(
    request: Request,
    limit: int = Query(1000, ge=1, le=10_000),
    offset: int = Query(0, ge=0, le=10_000_000),
    include_hidden: bool = False,
):
    conn = request.app.state.db
    from ..db.repo import AssetRepo

    repo = AssetRepo(conn)
    items = repo.list_all(limit, offset, include_hidden=include_hidden)
    for item in items:
        if item.get("thumbnail"):
            item["thumbnail"] = f"/api/v1/thumbnails/{item['id']}"
    facts_by_asset = repo.facts_for_many([item["id"] for item in items])
    for item in items:
        item["facts"] = facts_by_asset.get(item["id"], [])
    return {
        "items": items,
        "total": repo.count(visible_only=not include_hidden),
    }


@router.get("/assets/{asset_id}")
def get_asset(asset_id: str, request: Request):
    conn = request.app.state.db
    from ..db.repo import AssetRepo

    repo = AssetRepo(conn)
    asset = repo.get(asset_id)
    if not asset:
        raise HTTPException(status_code=404, detail="not found")
    if asset.get("thumbnail"):
        asset["thumbnail"] = f"/api/v1/thumbnails/{asset_id}"
    asset["facts"] = repo.facts_for(asset_id)
    return asset


@router.get("/assets/{asset_id}/analysis")
def asset_analysis(asset_id: str, request: Request):
    """The latest agent run for one asset and the tags it proposed.

    The detail panel shows these instead of invented values. `run` is null
    when the asset has never been analyzed.
    """
    conn = request.app.state.db
    if not conn.execute("SELECT 1 FROM assets WHERE id=?", (asset_id,)).fetchone():
        raise HTTPException(status_code=404, detail="not found")
    run = conn.execute(
        "SELECT id, analyzer, prompt_version, model, agent, latency_ms, abstained, created_at "
        "FROM run WHERE asset_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        (asset_id,),
    ).fetchone()
    if not run:
        return {"run": None, "hypotheses": []}
    hypotheses = conn.execute(
        "SELECT facet, value, confidence, evidence, status FROM hypothesis "
        "WHERE run_id=? ORDER BY confidence DESC",
        (run[0],),
    ).fetchall()
    return {
        "run": {
            "analyzer": run[1],
            "promptVersion": run[2],
            "model": run[3],
            "agent": run[4],
            "latencyMs": run[5],
            "abstained": bool(run[6]),
            "createdAt": run[7],
        },
        "hypotheses": [
            {"facet": h[0], "value": h[1], "confidence": h[2], "evidence": h[3], "status": h[4]}
            for h in hypotheses
        ],
    }


@router.post("/assets/{asset_id}/approve-capture")
def approve_capture(asset_id: str, request: Request):
    """The user looked at a suspect capture and wants it in answers."""
    conn = request.app.state.db
    with write_lock(conn):
        row = conn.execute("SELECT capture_meta FROM assets WHERE id=?", (asset_id,)).fetchone()
        meta = json.loads(row[0]) if row and row[0] else None
        if not meta or not isinstance(meta.get("quality"), dict):
            raise HTTPException(status_code=404, detail="no such capture")
        meta["quality"]["approved"] = True
        conn.execute(
            "UPDATE assets SET capture_meta=? WHERE id=?",
            (json.dumps(meta, sort_keys=True), asset_id),
        )
    return {"id": asset_id, "approved": True}


@router.get("/layout")
def layout(request: Request):
    """Persisted positions. Computed once per library change, never per request."""
    from ..layout import compute_layout

    conn = request.app.state.db
    return compute_layout(conn)


@router.post("/layout/recompute")
def recompute_layout(request: Request):
    from ..layout import compute_layout

    conn = request.app.state.db
    return compute_layout(conn, force=True)


@router.get("/thumbnails/{asset_id}")
def thumbnail(asset_id: str, request: Request):
    conn = request.app.state.db
    row = conn.execute("SELECT thumbnail FROM assets WHERE id=?", (asset_id,)).fetchone()
    if not row or not row[0]:
        raise HTTPException(status_code=404, detail="no thumbnail")
    cfg = request.app.state.cfg
    raw = row[0]
    if os.path.isabs(raw):
        candidates = [raw]
    else:
        candidates = [os.path.join(cfg.library_path, raw)]
        # Row values from an older seed may point at the corpus instead of the
        # library. Resolve those too rather than showing a broken tile.
        corpus = getattr(cfg, "corpus_path", "") or os.environ.get("FOVICA_CORPUS", "")
        if corpus:
            candidates.append(os.path.normpath(os.path.join(corpus, "..", raw)))
        if getattr(cfg, "dev", False):
            # The dev sidecar runs from `<repo>/sidecar`, so old rows written
            # as `corpus/files/...` resolve against the repository root.
            candidates.append(os.path.normpath(os.path.join(os.getcwd(), "..", raw)))
            candidates.append(os.path.normpath(os.path.join(os.getcwd(), raw)))
    path = next((candidate for candidate in candidates if os.path.exists(candidate)), None)
    if not path:
        raise HTTPException(status_code=404, detail="file missing")
    media_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type, headers=THUMBNAIL_HEADERS)

@router.get('/similar')
def similar(
    request: Request,
    q: str = Query('', max_length=500),
    limit: int = Query(20, ge=1, le=1000),
):
    from ..embeddings import (
        cosine_similarity,
        embed_text,
        embedding_status,
        is_ready,
        start_warmup,
    )

    if os.environ.get("FOVICA_WARM_EMBEDDINGS") == "1" and not is_ready():
        start_warmup()
    status = embedding_status()
    conn = request.app.state.db
    query_emb = embed_text(q) if (q and status["ready"]) else None
    rows = conn.execute(
        'SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, '
        'summary, seed, thumbnail, width, height, status, confidence, embedding FROM assets '
        'WHERE superseded_by IS NULL AND retired_at IS NULL'
    ).fetchall()
    cols = ['id', 'asset_index', 'region', 'region_name', 'region_index', 'label', 'kind',
            'facets_json', 'summary', 'seed', 'thumbnail', 'width', 'height', 'status', 'confidence', 'embedding']
    results = []
    for r in rows:
        d = dict(zip(cols, r))
        d['index'] = d.pop('asset_index')
        d['facets'] = json.loads(d.pop('facets_json'))
        if query_emb and d.get('embedding'):
            sim = cosine_similarity(query_emb, d['embedding'])
            d['similarity'] = sim
        else:
            d['similarity'] = 0.0
        if d.get('thumbnail'):
            d['thumbnail'] = '/api/v1/thumbnails/' + d['id']
        d.pop('embedding', None)
        results.append(d)
    results.sort(key=lambda x: -x.get('similarity', 0))
    return {
        'items': results[:limit],
        'total': len(results),
        'embedding': status['state'],
    }
