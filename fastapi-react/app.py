"""FastAPI local web/API gateway for the existing guarded MedBridge service."""
from __future__ import annotations

import os
import subprocess
import time
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
NODE_PORT = int(os.getenv("MEDBRIDGE_NODE_PORT", "4174"))
MAX_PROXY_BODY = 7_000_000
node_process: subprocess.Popen | None = None


def node_backend_ready() -> bool:
    """A 401 from the protected state route proves the Node API is listening."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{NODE_PORT}/api/state", timeout=0.3):
            return True
    except urllib.error.HTTPError as error:
        return error.code == 401
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def wait_for_node_backend(process: subprocess.Popen, timeout: float = 10.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            return False
        if node_backend_ready():
            return True
        time.sleep(0.05)
    return False


async def bounded_request_body(request: Request) -> bytes:
    chunks = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_PROXY_BODY:
            raise HTTPException(413, "Request exceeds the 7 MB gateway limit.")
        chunks.append(chunk)
    return b"".join(chunks)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global node_process
    env = os.environ.copy()
    env["PORT"] = str(NODE_PORT)
    env.setdefault("MEDBRIDGE_DATA_FILE", str(HERE / "data" / "medbridge.sqlite"))
    node_process = subprocess.Popen(["node", "src/server.js"], cwd=ROOT, env=env)
    try:
        if not wait_for_node_backend(node_process):
            raise RuntimeError("MedBridge Node workflow backend failed readiness before startup timeout.")
        yield
    finally:
        if node_process and node_process.poll() is None:
            node_process.terminate()
            try:
                node_process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                node_process.kill()


app = FastAPI(title="MedBridge FastAPI + React", version="0.1.0", lifespan=lifespan)


@app.get("/api/health")
def health():
    ready = node_process is not None and node_process.poll() is None and node_backend_ready()
    payload = {"ok": ready, "frontend": "React", "apiGateway": "FastAPI", "workflowBackend": "MedBridge Node API", "workflowBackendReady": ready}
    return payload if ready else JSONResponse(payload, status_code=503)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def proxy_api(path: str, request: Request):
    """Forward only same-origin API requests; preserve auth cookies and status."""
    if node_process is None or node_process.poll() is not None:
        return Response('{"error":"MedBridge workflow service is unavailable."}', status_code=503, media_type="application/json")
    target = f"http://127.0.0.1:{NODE_PORT}/api/{path}"
    query = str(request.url.query)
    if query:
        target += f"?{query}"
    headers = {}
    for key in ("content-type", "cookie"):
        if value := request.headers.get(key):
            headers[key] = value
    try:
        body = await bounded_request_body(request)
    except HTTPException as error:
        return JSONResponse({"error": error.detail}, status_code=error.status_code)
    outgoing = urllib.request.Request(target, data=body or None, headers=headers, method=request.method)
    try:
        result = urllib.request.urlopen(outgoing, timeout=65)
    except urllib.error.HTTPError as error:
        result = error
    except (urllib.error.URLError, TimeoutError):
        return Response('{"error":"MedBridge workflow service is unavailable."}', status_code=503, media_type="application/json")
    payload = result.read(1_000_000)
    response_headers = {"cache-control": "no-store", "x-content-type-options": "nosniff"}
    for key in ("content-type", "set-cookie"):
        if value := result.headers.get(key):
            response_headers[key] = value
    return Response(payload, status_code=result.status, headers=response_headers)


if (HERE / "dist").is_dir():
    app.mount("/assets", StaticFiles(directory=HERE / "dist" / "assets"), name="assets")


@app.get("/{path:path}")
def frontend(path: str):
    index = HERE / "dist" / "index.html"
    if index.is_file():
        return FileResponse(index)
    return Response("React UI not built. Run npm ci && npm run build in fastapi-react/.", status_code=503, media_type="text/plain")
