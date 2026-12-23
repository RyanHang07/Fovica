"""Review endpoints: the derived queue and the correction writes."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from .. import review

router = APIRouter()


class VerdictItem(BaseModel):
    asset_id: str = Field(min_length=1, max_length=200)
    facet: str = Field(min_length=1, max_length=40)
    value: str = Field(min_length=1, max_length=40)
    verdict: Literal["accepted", "rejected"]
    override_fact: bool = False


class VerdictRequest(BaseModel):
    items: list[VerdictItem] = Field(default_factory=list)


class EditItem(BaseModel):
    asset_id: str = Field(min_length=1, max_length=200)
    facet: str = Field(min_length=1, max_length=40)
    from_value: str | None = Field(default=None, max_length=40)
    to_value: str | None = Field(default=None, max_length=40)


class EditRequest(BaseModel):
    items: list[EditItem] = Field(default_factory=list)


class HypothesisState(BaseModel):
    id: str = Field(max_length=200)
    status: Literal["pending", "accepted", "rejected", "conflicted"]
    promoted: bool


class ConflictState(BaseModel):
    id: str = Field(max_length=200)
    resolved: str = Field(max_length=40)


class CorrectionState(BaseModel):
    value: str = Field(max_length=200)
    verdict: Literal["accepted", "rejected"]
    created_at: str = Field(max_length=64)


class RestoreItem(BaseModel):
    asset_id: str = Field(min_length=1, max_length=200)
    facet: str = Field(min_length=1, max_length=40)
    values: list[str]
    hypotheses: list[HypothesisState] = Field(default_factory=list)
    conflicts: list[ConflictState] = Field(default_factory=list)
    corrections: list[CorrectionState] = Field(default_factory=list)


class RestoreRequest(BaseModel):
    items: list[RestoreItem] = Field(default_factory=list)


class RetryRequest(BaseModel):
    job_ids: list[str] = Field(default_factory=list)


@router.get("/review/queue")
def review_queue(request: Request):
    return review.queue(request.app.state.db)


@router.post("/review/verdict")
def review_verdict(request: Request, body: VerdictRequest):
    return review.verdict(
        request.app.state.db, [item.model_dump() for item in body.items]
    )


@router.post("/review/edit")
def review_edit(request: Request, body: EditRequest):
    return review.edit(
        request.app.state.db, [item.model_dump() for item in body.items]
    )


@router.post("/review/restore")
def review_restore(request: Request, body: RestoreRequest):
    """Undo: takes the `undo` rows an accept, reject or edit answered with."""
    return review.restore(
        request.app.state.db, [item.model_dump() for item in body.items]
    )


@router.post("/review/retry")
def review_retry(request: Request, body: RetryRequest):
    return review.retry(request.app.state.db, body.job_ids)
