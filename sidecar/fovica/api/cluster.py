"""Cluster & edges endpoints."""
import os
import json
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from ..cluster.engine import ClusterEngine

router = APIRouter()


def answers_with(capture_meta: str | None) -> bool:
    """A capture that looks broken stays out of answers until it is approved."""
    if not capture_meta:
        return True
    quality = json.loads(capture_meta).get("quality") or {}
    return quality.get("state") != "suspect" or bool(quality.get("approved"))


class QueryRequest(BaseModel):
    query: str = Field(max_length=500)
    use_embeddings: bool = True
    # The app answers from approved references; the search tests use them all.
    approved_only: bool = False


@router.post("/query")
def query(req: QueryRequest, request: Request):
    conn = request.app.state.db
    cfg = request.app.state.cfg
    rows = conn.execute(
        "SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, "
        "summary, seed, thumbnail, width, height, status, confidence, embedding, capture_meta FROM assets "
        "WHERE superseded_by IS NULL AND retired_at IS NULL"
        + (" AND checked_at IS NOT NULL" if req.approved_only else "")
    ).fetchall()
    cols = ["id", "asset_index", "region", "region_name", "region_index", "label", "kind",
            "facets_json", "summary", "seed", "thumbnail", "width", "height", "status", "confidence", "embedding", "capture_meta"]
    from ..db.repo import AssetRepo

    repo = AssetRepo(conn)
    assets = []
    for r in rows:
        d = dict(zip(cols, r))
        if not answers_with(d.pop("capture_meta")):
            continue
        d["index"] = d.pop("asset_index")
        d["facets"] = json.loads(d.pop("facets_json"))
        d["regionName"] = d.get("region_name") or d.get("region")
        d["sources"] = repo.sources_for(d["id"])
        d["sourceCount"] = len(d["sources"])
        assets.append(d)
    # Regions always mirror the live assets. `region_defs` supplies names and
    # order; a stale table can never make query counts disagree with the map.
    name_rows = conn.execute("SELECT id, name FROM region_defs").fetchall()
    names = {row[0]: row[1] for row in name_rows}
    order = {row[0]: index for index, row in enumerate(name_rows)}
    counts: dict[str, int] = {}
    for asset in assets:
        region_id = asset.get("region") or ""
        counts[region_id] = counts.get(region_id, 0) + 1
    region_ids = sorted(
        counts,
        key=lambda rid: (order.get(rid, len(order)), -counts[rid], rid),
    )
    regions = [
        {"id": rid, "name": names.get(rid, rid), "count": counts[rid]}
        for rid in region_ids
    ]
    dict_path = os.path.join(os.path.dirname(__file__), "..", "..", "..", "schema", "facet-dictionary.json")
    dict_path = os.path.abspath(dict_path)
    if not os.path.exists(dict_path):
        dict_path = os.path.normpath(os.path.join(os.getcwd(), "..", "schema", "facet-dictionary.json"))
    if not os.path.exists(dict_path):
        dict_path = os.path.join(cfg.library_path, "..", "schema", "facet-dictionary.json")
    engine = ClusterEngine(assets, regions, dict_path)
    result = engine.build(req.query)
    result.setdefault("meta", {})
    # Hybrid scoring: annotate with embedding similarity once CLIP is warm.
    # Loading the model takes ~15 s on a cold process; a query never waits on
    # it. The response says which state answered so the UI can tell the user
    # that similarity is still warming while lexical results are complete.
    if not req.use_embeddings:
        result["meta"]["embedding"] = "off"
    else:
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
        result["meta"]["embedding"] = status["state"]
        if status["ready"]:
            try:
                q_emb = embed_text(req.query)
                if q_emb:
                    # Re-rank evidence by combined score
                    for ev in result.get("evidence", []):
                        aid = ev.get("assetId")
                        asset = next((a for a in assets if a["id"] == aid), None)
                        if asset and asset.get("embedding"):
                            sim = cosine_similarity(q_emb, asset["embedding"])
                            ev["similarity"] = round(sim, 3)
                    # Add embedding similarity to stats
                    sims = [
                        cosine_similarity(q_emb, a["embedding"])
                        for a in assets
                        if a.get("embedding")
                    ]
                    if sims:
                        result["meta"]["avg_similarity"] = round(
                            sum(sims) / len(sims), 3
                        )
                        result["meta"]["max_similarity"] = round(max(sims), 3)
            except Exception:
                result["meta"]["embedding"] = "failed"
    return result


@router.get("/edges")
def edges(
    request: Request,
    neighbours: int = Query(3, ge=1, le=20),
    minimum: float = Query(0.6, ge=0, le=1),
):
    """Likeness edges from the CLIP embeddings.

    Only references that were actually embedded can claim likeness. Anything
    else stays an isolated point rather than inventing a relationship, so the
    field never shows a connection it cannot explain.
    """
    import numpy as np

    conn = request.app.state.db
    rows = conn.execute(
        "SELECT id, embedding FROM assets "
        "WHERE embedding IS NOT NULL AND superseded_by IS NULL AND retired_at IS NULL"
    ).fetchall()
    if len(rows) < 2:
        return {"items": []}

    ids = [row[0] for row in rows]
    matrix = np.stack(
        [
            np.frombuffer(row[1], dtype=np.int8).astype(np.float32) / 127.0
            for row in rows
        ]
    )
    matrix /= np.clip(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-6, None)
    sims = matrix @ matrix.T
    np.fill_diagonal(sims, -1.0)

    k = max(1, min(neighbours, len(ids) - 1))
    pairs: dict[tuple[str, str], float] = {}
    for index in range(len(ids)):
        for other in np.argsort(sims[index])[::-1][:k]:
            score = float(sims[index, int(other)])
            if score < minimum:
                continue
            a, b = sorted((ids[index], ids[int(other)]))
            pairs[(a, b)] = max(pairs.get((a, b), 0.0), score)

    items = []
    for (a, b), score in sorted(pairs.items(), key=lambda item: -item[1]):
        items.append(
            {
                "id": f"like:{a}|{b}",
                "source": a,
                "target": b,
                "kind": "likeness",
                "a": round(score, 3),
                "traits": [
                    {
                        "facet": "style",
                        "value": "visual_likeness",
                        "label": "Visual likeness",
                        "weight": round(score, 3),
                    }
                ],
            }
        )
    return {"items": items}


@router.get("/edges/{a}/{b}/explain")
def explain(a: str, b: str, request: Request):
    return {"source": a, "target": b, "formula": "", "traits": []}