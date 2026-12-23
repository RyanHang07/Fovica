"""FastAPI app factory."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ..config import default_cors_origins
from .guard import LoopbackGuard
from .health import router as health_router
from .ingest import router as ingest_router
from .assets import router as assets_router
from .cluster import router as cluster_router
from .enrich import router as enrich_router
from .review import router as review_router
from .settings import router as settings_router


def create_app(cfg):
    if not cfg.token:
        raise ValueError("the sidecar needs a token")
    app = FastAPI(title="Fovica sidecar", version="0.1.0")
    app.state.cfg = cfg

    # Outermost last: CORS answers preflights, which carry no token, and adds its
    # headers to refusals so the window can read them. The token travels in an
    # Authorization header, not a cookie, so credentialed CORS is unnecessary.
    app.add_middleware(LoopbackGuard, token=cfg.token)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=getattr(cfg, "cors_origins", None) or default_cors_origins(),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health_router, prefix="/api/v1")
    app.include_router(ingest_router, prefix="/api/v1")
    app.include_router(assets_router, prefix="/api/v1")
    app.include_router(cluster_router, prefix="/api/v1")
    app.include_router(enrich_router, prefix="/api/v1")
    app.include_router(review_router, prefix="/api/v1")
    app.include_router(settings_router, prefix="/api/v1")

    # Apply schema on startup
    @app.on_event("startup")
    def startup():
        import os
        from ..backup import before_upgrade
        from ..db.connection import ThreadLocalDB
        from ..db.migrations import run_migrations
        from ..seed import (
            backfill_capture_facets,
            backfill_capture_quality,
            ensure_documents,
            read_manifest,
            seed_from_manifest,
            sync_region_defs,
        )

        schema_path = os.path.join(os.path.dirname(__file__), "..", "db", "schema.sql")
        schema_path = os.path.abspath(schema_path)
        before_upgrade(cfg.db_path, schema_path)
        db = ThreadLocalDB(cfg.db_path)
        app.state.db = db
        run_migrations(db, schema_path)
        # Auto-seed only an empty library. Re-seeding on every launch would
        # recompute CLIP vectors for assets that already exist.
        corpus_path = getattr(cfg, "corpus_path", "") or os.environ.get("FOVICA_CORPUS", "")
        if corpus_path and os.path.exists(os.path.join(corpus_path, "manifest.jsonl")):
            existing = db.execute("SELECT COUNT(*) FROM assets").fetchone()[0]
            if existing == 0:
                seeded = seed_from_manifest(db, corpus_path, cfg.library_path)
                if seeded:
                    print(f"Seeded {seeded} assets from corpus", flush=True)
            else:
                # Older seeded libraries predate the document spine. The
                # manifest hash is enough to link them without re-extracting.
                linked = ensure_documents(db, read_manifest(corpus_path))
                if linked:
                    print(f"Linked {linked} seeded assets to documents", flush=True)

        # Captures imported before deterministic derivation still carry only
        # measured facts. Derive their facets/regions from those facts once,
        # then mirror the live asset groups into region_defs.
        derived = 0
        try:
            derived = backfill_capture_facets(db)
            if derived:
                print(f"Derived facets for {derived} captures", flush=True)
        except Exception as exc:  # pragma: no cover - startup must not die here
            print(f"[fovica] capture facet backfill failed: {exc}", flush=True)
        try:
            marked = backfill_capture_quality(db)
            if marked:
                print(f"Recorded capture quality for {marked} captures", flush=True)
        except Exception as exc:  # pragma: no cover - startup must not die here
            print(f"[fovica] capture quality backfill failed: {exc}", flush=True)
        try:
            sync_region_defs(db)
            db.commit()
        except Exception as exc:  # pragma: no cover - startup must not die here
            print(f"[fovica] region sync failed: {exc}", flush=True)

        # Positions must exist before the first map frame. This is a no-op when
        # the persisted layout already matches the asset count.
        from ..layout import compute_layout

        try:
            rows = compute_layout(db, force=bool(derived)).get("rows", [])
            print(f"Layout ready: {len(rows)} rows", flush=True)
        except Exception as exc:  # pragma: no cover - startup must not die here
            print(f"[fovica] startup layout failed: {exc}", flush=True)

        # One queued job per asset that has never been scheduled. Startup only:
        # an import before the next launch simply joins the queue then.
        from ..enrich import service as enrich_service

        try:
            queued = enrich_service.seed_queue(db)
            if queued:
                print(f"Queued {queued} assets for enrichment", flush=True)
        except Exception as exc:  # pragma: no cover
            print(f"[fovica] enrichment queue seed failed: {exc}", flush=True)

        # Warm CLIP in the background once the server is starting. `/health`
        # stays fast and `/query` never waits on the model; it reports the
        # embedding state until the vectors are available.
        if os.environ.get("FOVICA_WARM_EMBEDDINGS") == "1":
            try:
                from ..embeddings import start_warmup

                start_warmup()
            except Exception as exc:  # pragma: no cover - startup must not die here
                print(f"[fovica] embedding warmup failed to start: {exc}", flush=True)

    return app