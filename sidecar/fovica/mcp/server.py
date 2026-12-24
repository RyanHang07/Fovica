"""A minimal stdio MCP server for the three Fovica tools.

Hand-rolled on purpose: the wire is three methods and three tools, so the shim
adds no SDK dependency to the sidecar. It reads `runtime.json` on every call, so
an app restart (new port, new token) never needs a config edit.
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from pathlib import Path
from urllib import error, request

SERVER_NAME = "fovica"
SERVER_VERSION = "0.1.0"
SESSION_ID = f"shim-{uuid.uuid4().hex}"

TOOLS = [
    {
        "name": "fovica_next_batch",
        "description": (
            "Lease the next Fovica enrichment batch. Returns one TextContent block "
            "with the batch JSON, followed by one ImageContent block per job in "
            "image_index order. Call again only after submitting this batch."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "fovica_submit_result",
        "description": (
            "Submit one payload per leased job. Invalid assets are rejected "
            "individually with repair instructions; valid siblings are accepted."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "batch_id": {"type": "string"},
                "results": {"type": "array", "items": {"type": "object"}},
                "client": {
                    "type": "object",
                    "properties": {
                        "prompt_version": {"type": "string"},
                        "facet_dict_version": {"type": "string"},
                        "model": {"type": "string"},
                        "agent": {"type": "string"},
                    },
                    "additionalProperties": False,
                },
            },
            "required": ["batch_id", "results"],
            "additionalProperties": False,
        },
    },
    {
        "name": "fovica_fail_job",
        "description": (
            "Report one leased job that cannot be labelled. Terminal only after "
            "the retry budget is spent."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string"},
                "reason": {
                    "type": "string",
                    "enum": [
                        "unreadable",
                        "unsupported",
                        "too_large",
                        "model_refused",
                        "other",
                    ],
                },
                "detail": {"type": "string"},
            },
            "required": ["job_id", "reason"],
            "additionalProperties": False,
        },
    },
]


class Unavailable(Exception):
    """The sidecar is not running, or runtime.json is gone."""


class LocalOnly(Exception):
    """The user keeps previews on this machine."""


def runtime_path() -> Path:
    override = os.environ.get("FOVICA_RUNTIME")
    if override:
        return Path(override)
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "com.fovica.app" / "runtime.json"
    return Path.home() / ".config" / "fovica" / "runtime.json"


def process_alive(pid: int) -> bool:
    if os.name != "nt":
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        except PermissionError:
            pass
        return True
    # os.kill would end the process on Windows, whatever the signal.
    import ctypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = ctypes.c_void_p
    kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    kernel32.GetExitCodeProcess.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel32.OpenProcess(0x1000, 0, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ctypes.get_last_error() == 5  # Access denied: it exists.
    try:
        code = ctypes.c_uint32()
        return bool(kernel32.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
    finally:
        kernel32.CloseHandle(handle)


def read_runtime() -> dict:
    path = runtime_path()
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise Unavailable(f"cannot read {path}: {exc}") from exc
    if not payload.get("port"):
        raise Unavailable("runtime.json has no port")
    if payload.get("pid") and not process_alive(int(payload["pid"])):
        # Never send the token to whatever took over the port since.
        raise Unavailable("runtime.json is left over from a closed app")
    return payload


def post(path: str, payload: dict, timeout: float = 60.0) -> dict:
    runtime = read_runtime()
    host = runtime.get("host") or "127.0.0.1"
    port = runtime["port"]
    token = runtime.get("token") or ""
    body = json.dumps(payload).encode("utf-8")
    req = request.Request(
        f"http://{host}:{port}{path}",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
    )
    try:
        with request.urlopen(req, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        if exc.code == 403 and "local_only" in detail:
            raise LocalOnly() from exc
        raise RuntimeError(f"sidecar returned {exc.code}: {detail}") from exc
    except (error.URLError, OSError, TimeoutError) as exc:
        raise Unavailable(f"sidecar unreachable: {exc}") from exc


def _text(value) -> dict:
    return {"type": "text", "text": value if isinstance(value, str) else json.dumps(value)}


def _result(content: list[dict], is_error: bool = False) -> dict:
    result = {"content": content}
    if is_error:
        result["isError"] = True
    return result


def tool_next_batch(arguments: dict) -> dict:
    data = post("/api/v1/enrich/next", {"session_id": SESSION_ID})
    batch = data.get("batch") or {}
    content = [_text(json.dumps(batch, separators=(",", ":")))]
    for image in data.get("images") or []:
        content.append(
            {
                "type": "image",
                "data": image["data"],
                "mimeType": image.get("mime_type") or "image/jpeg",
            }
        )
    return _result(content)


def tool_submit_result(arguments: dict) -> dict:
    batch_id = arguments.get("batch_id")
    results = arguments.get("results")
    if not isinstance(batch_id, str) or not isinstance(results, list):
        return _result([_text("batch_id and results are required")], is_error=True)
    data = post(
        "/api/v1/enrich/submit",
        {
            "session_id": SESSION_ID,
            "batch_id": batch_id,
            "client": arguments.get("client") or {},
            "results": results,
        },
        timeout=30.0,
    )
    return _result([_text(json.dumps(data, separators=(",", ":")))])


def tool_fail_job(arguments: dict) -> dict:
    job_id = arguments.get("job_id")
    reason = arguments.get("reason")
    if not isinstance(job_id, str) or not isinstance(reason, str):
        return _result([_text("job_id and reason are required")], is_error=True)
    data = post(
        "/api/v1/enrich/fail",
        {
            "job_id": job_id,
            "reason": reason,
            "detail": arguments.get("detail") or "",
        },
        timeout=30.0,
    )
    return _result([_text(json.dumps(data, separators=(",", ":")))])


def call_tool(name: str, arguments: dict) -> dict:
    handlers = {
        "fovica_next_batch": tool_next_batch,
        "fovica_submit_result": tool_submit_result,
        "fovica_fail_job": tool_fail_job,
    }
    handler = handlers.get(name)
    if handler is None:
        return _result([_text(f"unknown tool {name}")], is_error=True)
    try:
        return handler(arguments)
    except Unavailable as exc:
        return _result(
            [
                _text(
                    "FOVICA_UNAVAILABLE: open the Fovica desktop app, then tell the "
                    f"user the enrichment loop is stopped. ({exc})"
                )
            ],
            is_error=True,
        )
    except LocalOnly:
        return _result(
            [
                _text(
                    "FOVICA_LOCAL_ONLY: Local-only mode is on in Fovica, so no "
                    "previews are handed out. Stop here and tell the user; only "
                    "they should turn it off, in Settings."
                )
            ],
            is_error=True,
        )
    except RuntimeError as exc:
        return _result([_text(f"FOVICA_ERROR: {exc}")], is_error=True)


def handle(message: dict) -> dict | None:
    if "id" not in message:
        return None  # notification
    request_id = message.get("id")
    method = message.get("method")
    params = message.get("params") or {}

    if method == "initialize":
        requested = params.get("protocolVersion")
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "protocolVersion": requested if isinstance(requested, str) else "2024-11-05",
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": request_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": request_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments") or {}
        if not isinstance(arguments, dict):
            arguments = {}
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": call_tool(str(name), arguments),
        }
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"method not found: {method}"},
    }


def send(message: dict) -> None:
    sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError as exc:
            send(
                {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": f"parse error: {exc}"},
                }
            )
            continue
        if isinstance(message, list):
            responses = [response for response in (handle(item) for item in message) if response]
            if responses:
                send(responses)
            continue
        if not isinstance(message, dict):
            continue
        response = handle(message)
        if response is not None:
            send(response)


if __name__ == "__main__":
    main()
