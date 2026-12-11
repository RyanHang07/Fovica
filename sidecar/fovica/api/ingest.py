"""Ingest endpoints.

The endpoints only parse the request and schedule layout. Dedupe, extraction
and persistence live in `fovica.library` so the same code can be tested
without HTTP.
"""
from fastapi import APIRouter, Request
from pydantic import BaseModel

from .. import library
from ..layout import schedule_recompute

router = APIRouter()


class IngestRequest(BaseModel):
    paths: list[str]
    kind: str = "auto"


def _respond(request: Request, result: dict) -> dict:
    if result.get("assets"):
        # Positions land off the request path; the map eases to them when they
        # arrive instead of holding the import open.
        schedule_recompute(request.app.state.cfg.db_path)
    return result


@router.post("/ingest/images")
def ingest_images(req: IngestRequest, request: Request):
    return _respond(
        request,
        library.ingest_images(request.app.state.db, request.app.state.cfg, req.paths),
    )


@router.post("/ingest/fonts")
def ingest_fonts(req: IngestRequest, request: Request):
    return _respond(
        request,
        library.ingest_fonts(request.app.state.db, request.app.state.cfg, req.paths),
    )


@router.post("/ingest/pdfs")
def ingest_pdfs(req: IngestRequest, request: Request):
    return _respond(
        request,
        library.ingest_pdfs(request.app.state.db, request.app.state.cfg, req.paths),
    )


@router.post("/ingest/urls")
def ingest_urls(req: IngestRequest, request: Request):
    return _respond(
        request,
        library.ingest_urls(request.app.state.db, request.app.state.cfg, req.paths),
    )
