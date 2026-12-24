"""Read and change the settings the sidecar enforces."""
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StrictBool

from ..backup import export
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


class BackupRequest(BaseModel):
    directory: str = Field(min_length=1, max_length=1000)
    settings: dict = Field(default_factory=dict)


@router.post("/backup")
def write_backup(request: Request, body: BackupRequest):
    cfg = request.app.state.cfg
    try:
        return export(cfg.db_path, cfg.library_path, body.directory, body.settings)
    except (OSError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
