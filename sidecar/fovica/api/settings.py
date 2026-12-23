"""Read and change the settings the sidecar enforces."""
from fastapi import APIRouter, Request
from pydantic import BaseModel, StrictBool

from ..settings import local_only, set_local_only

router = APIRouter()


class SettingsUpdate(BaseModel):
    local_only: StrictBool


@router.get("/settings")
def read_settings(request: Request):
    return {"local_only": local_only(request.app.state.db)}


@router.put("/settings")
def write_settings(request: Request, body: SettingsUpdate):
    set_local_only(request.app.state.db, body.local_only)
    return {"local_only": body.local_only}
