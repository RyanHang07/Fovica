from fastapi import APIRouter, Request

router = APIRouter()


@router.get("/health")
def health(request: Request):
    from ..embeddings import embedding_status

    cfg = request.app.state.cfg
    conn = request.app.state.db
    count = conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
    return {
        "status": "ok",
        "version": "0.1.0",
        "db": {"path": cfg.db_path, "wal": True, "schemaVersion": "0001_init", "assets": count},
        "embedding": embedding_status(),
    }