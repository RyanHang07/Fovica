"""A fake OpenCode agent that drives the real stdio shim.

Used by `test_mcp.py` offline. It speaks the same three tools an OpenCode agent
would, so a passing run proves the wire shape from runtime.json to images.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
FIXTURES = HERE / "fixtures" / "agent"


def _render(value, asset_id: str, version: str):
    if isinstance(value, str):
        return value.replace("$ASSET_ID", asset_id).replace(
            "$FACET_DICT_VERSION", version
        )
    if isinstance(value, list):
        return [_render(item, asset_id, version) for item in value]
    if isinstance(value, dict):
        return {key: _render(item, asset_id, version) for key, item in value.items()}
    return value


def payload(name: str, asset_id: str, version: str) -> dict:
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    return _render(data, asset_id, version)


class Shim:
    def __init__(self, runtime: Path):
        env = os.environ.copy()
        env["FOVICA_RUNTIME"] = str(runtime)
        env["PYTHONPATH"] = str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "fovica.mcp"],
            cwd=str(ROOT),
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        self.next_id = 0

    def request(self, method: str, params: dict | None = None) -> dict:
        self.next_id += 1
        message = {"jsonrpc": "2.0", "id": self.next_id, "method": method}
        if params is not None:
            message["params"] = params
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                stderr = self.proc.stderr.read()
                raise RuntimeError(f"shim closed its stdout: {stderr}")
            response = json.loads(line)
            if response.get("id") == self.next_id:
                return response

    def notify(self, method: str, params: dict | None = None) -> None:
        message = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            message["params"] = params
        self.proc.stdin.write(json.dumps(message) + "\n")
        self.proc.stdin.flush()

    def call(self, name: str, arguments: dict | None = None) -> dict:
        response = self.request(
            "tools/call", {"name": name, "arguments": arguments or {}}
        )
        if "error" in response:
            raise AssertionError(f"MCP error for {name}: {response['error']}")
        return response["result"]

    def close(self) -> None:
        try:
            self.proc.stdin.close()
        except OSError:
            pass
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def run_session(
    runtime: Path,
    *,
    invalid_assets: set[str] | None = None,
    abstain_assets: set[str] | None = None,
    max_batches: int = 10,
    expect_unavailable: bool = False,
) -> dict:
    invalid_assets = invalid_assets or set()
    abstain_assets = abstain_assets or set()
    shim = Shim(runtime)
    summary = {
        "batches": 0,
        "assets": 0,
        "images": 0,
        "accepted": 0,
        "rejected": 0,
        "exhausted": 0,
        "abstained": 0,
        "unavailable": False,
    }
    try:
        ready = shim.request(
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "fake-agent", "version": "0"},
            },
        )
        assert ready["result"]["serverInfo"]["name"] == "fovica"
        shim.notify("notifications/initialized")

        tools = shim.request("tools/list")["result"]["tools"]
        assert {tool["name"] for tool in tools} == {
            "fovica_next_batch",
            "fovica_submit_result",
            "fovica_fail_job",
        }

        if expect_unavailable:
            result = shim.call("fovica_next_batch", {})
            text = result["content"][0]["text"]
            assert result.get("isError") is True
            assert text.startswith("FOVICA_UNAVAILABLE")
            summary["unavailable"] = True
            return summary

        while summary["batches"] < max_batches:
            result = shim.call("fovica_next_batch", {})
            assert result.get("isError") is not True
            assert "structuredContent" not in result
            content = result["content"]
            batch = json.loads(content[0]["text"])
            images = content[1:]
            jobs = batch.get("jobs") or []
            if not jobs:
                break
            assert ".png" not in content[0]["text"]
            assert "thumbs" not in content[0]["text"]
            assert len(images) == len(jobs)
            assert [image["type"] for image in images] == ["image"] * len(jobs)
            summary["batches"] += 1
            summary["assets"] += len(jobs)
            summary["images"] += len(images)

            version = batch["facet_dict_version"]
            payloads = []
            for job in jobs:
                asset_id = job["asset_id"]
                if asset_id in abstain_assets:
                    payloads.append(payload("abstain.json", asset_id, version))
                elif asset_id in invalid_assets:
                    payloads.append(
                        payload("vocabulary_violation.json", asset_id, version)
                    )
                else:
                    payloads.append(payload("valid.json", asset_id, version))

            submitted = shim.call(
                "fovica_submit_result",
                {
                    "batch_id": batch["batch_id"],
                    "results": payloads,
                    "client": {
                        "prompt_version": "fovica-label-v2",
                        "facet_dict_version": version,
                        "model": "fake-vision",
                        "agent": "fake-agent",
                    },
                },
            )
            outcome = json.loads(submitted["content"][0]["text"])
            summary["accepted"] += len(outcome["accepted"])
            summary["abstained"] += sum(
                1 for item in outcome["accepted"] if item.get("abstained")
            )
            rejected = outcome.get("rejected") or []
            if rejected:
                summary["rejected"] += len(rejected)
                # One repair round, then the same bad asset exhausts.
                ids = {item["asset_id"] for item in rejected}
                retry = [item for item in payloads if item["asset_id"] in ids]
                retry_outcome = json.loads(
                    shim.call(
                        "fovica_submit_result",
                        {
                            "batch_id": batch["batch_id"],
                            "results": retry,
                            "client": {
                                "prompt_version": "fovica-label-v2",
                                "facet_dict_version": version,
                                "model": "fake-vision",
                                "agent": "fake-agent",
                            },
                        },
                    )["content"][0]["text"]
                )
                summary["exhausted"] += len(
                    retry_outcome.get("repair_exhausted") or []
                )
                summary["accepted"] += len(retry_outcome.get("accepted") or [])
            if outcome["pending_total"] == 0:
                break
        return summary
    finally:
        shim.close()


if __name__ == "__main__":  # manual smoke: pass a runtime.json path
    if len(sys.argv) != 2:
        raise SystemExit("usage: fake_agent.py <runtime.json>")
    print(json.dumps(run_session(Path(sys.argv[1])), indent=2))
