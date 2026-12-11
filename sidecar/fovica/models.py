"""Pydantic models mirroring app/src/types.ts."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


FacetName = Literal[
    "format", "composition", "type_class", "type_style", "hue",
    "color_treatment", "image_kind", "technique", "style",
]

AssetKind = Literal["image", "font", "pdf", "web"]

AssetStatus = Literal["new", "enriched", "review", "failed"]

FacetValues = dict[str, list[str]]


class SourceOrigin(BaseModel):
    name: str
    host: str
    collection: str
    uri: Optional[str] = None
    license: Optional[str] = None


class Asset(BaseModel):
    id: str
    index: int
    region: str
    regionName: str
    regionIndex: int
    label: str
    kind: AssetKind
    facets: FacetValues
    summary: str
    sources: list[SourceOrigin]
    sourceCount: int
    seed: int
    thumbnail: Optional[str] = None
    width: Optional[int] = None
    height: Optional[int] = None
    status: AssetStatus = "new"
    confidence: Optional[float] = None


class LayoutRow(BaseModel):
    assetId: str
    x: float
    y: float
    revision: int
    layoutVersion: Optional[int] = None


class EdgeTrait(BaseModel):
    facet: str
    value: str
    label: str
    weight: float


class Edge(BaseModel):
    id: str
    source: str
    target: str
    kind: Literal["likeness", "trait"]
    a: float
    traits: Optional[list[EdgeTrait]] = None


class FacetValueDef(BaseModel):
    value: str
    label: str
    count: Optional[int] = None


class FacetDef(BaseModel):
    name: str
    label: str
    hue: str
    badge: str
    values: list[FacetValueDef] = Field(default_factory=list)


class RegionDef(BaseModel):
    id: str
    name: str
    count: int


class HealthResponse(BaseModel):
    status: str = "ok"
    version: str = "0.1.0"
    db: dict = Field(default_factory=dict)