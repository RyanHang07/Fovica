"""Assets endpoints."""
import os
import json
import mimetypes
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import FileResponse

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
def list_assets(request: Request, limit: int = 1000, offset: int = 0):
    conn = request.app.state.db
    from ..db.repo import AssetRepo

    rows = conn.execute(
        "SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, "
        "summary, seed, thumbnail, width, height, status, confidence, document_sha, "
        "parent_id, page_index, page_count FROM assets "
        "ORDER BY asset_index LIMIT ? OFFSET ?",
        (limit, offset),
    ).fetchall()
    cols = ["id", "asset_index", "region", "region_name", "region_index", "label", "kind",
            "facets_json", "summary", "seed", "thumbnail", "width", "height", "status", "confidence",
            "document_sha", "parent_id", "page_index", "page_count"]
    items = []
    for r in rows:
        d = dict(zip(cols, r))
        d["index"] = d.pop("asset_index")
        d["facets"] = __import__("json").loads(d.pop("facets_json"))
        d["sources"] = []
        d["sourceCount"] = 0
        # fetch sources
        srcs = conn.execute(
            "SELECT name, host, collection, uri, license FROM asset_sources WHERE asset_id=?",
            (d["id"],),
        ).fetchall()
        d["sources"] = [{"name": s[0], "host": s[1], "collection": s[2], "uri": s[3], "license": s[4]} for s in srcs]
        d["sourceCount"] = len(d["sources"])
        if d.get("thumbnail"):
            d["thumbnail"] = f"/api/v1/thumbnails/{d['id']}"
        items.append(d)
    facts_by_asset = AssetRepo(conn).facts_for_many([item["id"] for item in items])
    for item in items:
        item["facts"] = facts_by_asset.get(item["id"], [])
    total = conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
    return {"items": items, "total": total}


@router.get("/assets/{asset_id}")
def get_asset(asset_id: str, request: Request):
    conn = request.app.state.db
    row = conn.execute(
        "SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, "
        "summary, seed, thumbnail, width, height, status, confidence, document_sha, "
        "parent_id, page_index, page_count FROM assets WHERE id=?",
        (asset_id,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="not found")
    cols = ["id", "asset_index", "region", "region_name", "region_index", "label", "kind",
            "facets_json", "summary", "seed", "thumbnail", "width", "height", "status", "confidence",
            "document_sha", "parent_id", "page_index", "page_count"]
    d = dict(zip(cols, row))
    d["index"] = d.pop("asset_index")
    d["facets"] = __import__("json").loads(d.pop("facets_json"))
    srcs = conn.execute(
        "SELECT name, host, collection, uri, license FROM asset_sources WHERE asset_id=?",
        (asset_id,),
    ).fetchall()
    d["sources"] = [{"name": s[0], "host": s[1], "collection": s[2], "uri": s[3], "license": s[4]} for s in srcs]
    d["sourceCount"] = len(d["sources"])
    if d.get("thumbnail"):
        d["thumbnail"] = f"/api/v1/thumbnails/{asset_id}"
    from ..db.repo import AssetRepo

    d["facts"] = AssetRepo(conn).facts_for(asset_id)
    return d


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
def similar(request: Request, q: str = '', limit: int = 20):
    from ..embeddings import embed_text, cosine_similarity

    conn = request.app.state.db
    query_emb = embed_text(q) if q else None
    rows = conn.execute(
        'SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, '
        'summary, seed, thumbnail, width, height, status, confidence, embedding FROM assets'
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
    return {'items': results[:limit], 'total': len(results)}
