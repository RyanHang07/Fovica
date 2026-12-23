"""Ingest endpoints.

The endpoints only parse the request and schedule layout. Dedupe, extraction
and persistence live in `fovica.library` so the same code can be tested
without HTTP.
"""
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import library
from ..layout import schedule_recompute

router = APIRouter()


class IngestRequest(BaseModel):
    paths: list[str] = Field(max_length=5000)
    kind: str = "auto"


class UrlSource(BaseModel):
    """One place a capture was discovered: a gallery listing or `direct`."""

    platform: str = "direct"
    listing_url: str | None = None
    listing_title: str | None = None
    credit: str | None = None
    award: str | None = None
    discovered_by: str = "manual"
    discovered_at: str | None = None


class UrlTarget(BaseModel):
    url: str
    sources: list[UrlSource] = Field(default_factory=list)
    terms_basis: str | None = None
    recapture: bool = False
    override_reason: str | None = None


class UrlIngestRequest(BaseModel):
    """Rich targets, plus the legacy `{paths}` form the desktop app still posts."""

    targets: list[UrlTarget] = Field(default_factory=list, max_length=500)
    paths: list[str] = Field(default_factory=list, max_length=500)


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
def ingest_urls(req: UrlIngestRequest, request: Request):
    targets = [target.model_dump() for target in req.targets]
    targets.extend({"url": path} for path in req.paths)
    return _respond(
        request,
        library.ingest_urls(request.app.state.db, request.app.state.cfg, targets),
    )
