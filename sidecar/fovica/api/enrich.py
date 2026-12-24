"""Enrichment endpoints used by the stdio MCP shim.

The shim is the only caller. These routes are still behind the launch token
because loopback is shared with every other local process.
"""
from __future__ import annotations

import base64

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..enrich import images, service
from ..settings import local_only

router = APIRouter()

LOCAL_ONLY_DETAIL = "local_only: Local-only mode is on, so no previews are handed out"


class NextRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=200)


class SubmitRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=200)
    batch_id: str = Field(min_length=1, max_length=200)
    client: dict = Field(default_factory=dict)
    results: list[dict] = Field(default_factory=list)


class FailRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=200)
    reason: str
    detail: str = ""


@router.get("/enrich/status")
def enrich_status(request: Request):
    return service.status(request.app.state.db)


@router.post("/enrich/next")
def enrich_next(request: Request, body: NextRequest):
    # The one place previews leave the sidecar for an agent.
    if local_only(request.app.state.db):
        raise HTTPException(status_code=403, detail=LOCAL_ONLY_DETAIL)
    cfg = request.app.state.cfg
    payload = service.next_batch(
        request.app.state.db, body.session_id, cfg.library_path
    )
    batch = payload["batch"]

    survivors: list[dict] = []
    encoded: list[dict] = []
    for job in payload["jobs"]:
        try:
            path = images.resolve(cfg.library_path, job["thumbnail"])
            if path is None:
                raise FileNotFoundError("preview image is missing")
            data = images.encode_indexed(path, len(encoded) + 1)
        except Exception as exc:  # unreadable preview is terminal for this job
            service.discard_job(
                request.app.state.db, job["job_id"], f"preview encode failed: {exc}"
            )
            continue
        encoded.append(data)
        survivors.append(
            {
                "job_id": job["job_id"],
                "asset_id": job["asset_id"],
                "image_index": len(encoded),
                "untrusted_label": next(
                    (item["untrusted_label"] for item in batch["jobs"] if item["job_id"] == job["job_id"]),
                    "",
                ),
                "kind": batch.get("kind") or "",
            }
        )

    batch["jobs"] = survivors
    return {
        "batch": batch,
        "images": [
            {
                "image_index": index + 1,
                "mime_type": "image/jpeg",
                "data": base64.b64encode(data).decode("ascii"),
            }
            for index, data in enumerate(encoded)
        ],
    }


@router.post("/enrich/submit")
def enrich_submit(request: Request, body: SubmitRequest):
    try:
        return service.submit_results(
            request.app.state.db,
            body.session_id,
            body.batch_id,
            body.client,
            body.results,
        )
    except KeyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/enrich/fail")
def enrich_fail(request: Request, body: FailRequest):
    try:
        return service.fail_job(
            request.app.state.db, body.job_id, body.reason, body.detail
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
