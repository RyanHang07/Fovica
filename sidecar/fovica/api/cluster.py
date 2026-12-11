"""Cluster & edges endpoints."""
import os
import json
from fastapi import APIRouter, Request
from pydantic import BaseModel

from ..cluster.engine import ClusterEngine

router = APIRouter()


class QueryRequest(BaseModel):
    query: str
    assets: list[dict] | None = None
    use_embeddings: bool = True


@router.post("/query")
def query(req: QueryRequest, request: Request):
    conn = request.app.state.db
    cfg = request.app.state.cfg
    # load assets from DB if not provided
    assets = req.assets
    if assets is None:
        rows = conn.execute(
            "SELECT id, asset_index, region, region_name, region_index, label, kind, facets_json, "
            "summary, seed, thumbnail, width, height, status, confidence, embedding FROM assets"
        ).fetchall()
        cols = ["id", "asset_index", "region", "region_name", "region_index", "label", "kind",
                "facets_json", "summary", "seed", "thumbnail", "width", "height", "status", "confidence", "embedding"]
        assets = []
        for r in rows:
            d = dict(zip(cols, r))
            d["index"] = d.pop("asset_index")
            d["facets"] = json.loads(d.pop("facets_json"))
            srcs = conn.execute("SELECT name, host, collection, uri, license FROM asset_sources WHERE asset_id=?", (d["id"],)).fetchall()
            d["sources"] = [{"name": s[0], "host": s[1], "collection": s[2], "uri": s[3], "license": s[4]} for s in srcs]
            d["sourceCount"] = len(d["sources"])
            assets.append(d)
    # regions
    rrows = conn.execute("SELECT id, name, count FROM region_defs").fetchall()
    regions = [{"id": r[0], "name": r[1], "count": r[2]} for r in rrows]
    if not regions:
        # fallback: derive from assets
        from collections import Counter
        c = Counter(a.get("region") for a in assets)
        regions = [{"id": rid, "name": rid, "count": n} for rid, n in c.items()]
    dict_path = os.path.join(os.path.dirname(__file__), "..", "..", "..", "schema", "facet-dictionary.json")
    dict_path = os.path.abspath(dict_path)
    if not os.path.exists(dict_path):
        dict_path = os.path.normpath(os.path.join(os.getcwd(), "..", "schema", "facet-dictionary.json"))
    if not os.path.exists(dict_path):
        dict_path = os.path.join(cfg.library_path, "..", "schema", "facet-dictionary.json")
    engine = ClusterEngine(assets, regions, dict_path)
    result = engine.build(req.query)
    # Hybrid scoring: boost by embedding similarity
    if req.use_embeddings:
        try:
            from ..embeddings import embed_text, cosine_similarity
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
                sims = [cosine_similarity(q_emb, a["embedding"]) for a in assets if a.get("embedding")]
                if sims:
                    result.setdefault("meta", {})
                    result["meta"]["avg_similarity"] = round(sum(sims) / len(sims), 3)
                    result["meta"]["max_similarity"] = round(max(sims), 3)
        except Exception:
            pass
    return result


@router.get("/edges")
def edges(request: Request, neighbours: int = 3, minimum: float = 0.6):
    """Likeness edges from the CLIP embeddings.

    Only references that were actually embedded can claim likeness. Anything
    else stays an isolated point rather than inventing a relationship, so the
    field never shows a connection it cannot explain.
    """
    import numpy as np

    conn = request.app.state.db
    rows = conn.execute(
        "SELECT id, embedding FROM assets WHERE embedding IS NOT NULL"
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