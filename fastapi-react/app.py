"""FastAPI local web/API gateway for the existing guarded MedBridge service."""
from __future__ import annotations

import os
import subprocess
import sys
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
NODE_PORT = int(os.getenv("MEDBRIDGE_NODE_PORT", "4174"))
node_process: subprocess.Popen | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global node_process
    env = os.environ.copy()
    env["PORT"] = str(NODE_PORT)
    env.setdefault("MEDBRIDGE_DATA_FILE", str(HERE / "data" / "medbridge.sqlite"))
    node_process = subprocess.Popen(["node", "src/server.js"], cwd=ROOT, env=env)
    try:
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
    return {"ok": True, "frontend": "React", "apiGateway": "FastAPI", "workflowBackend": "MedBridge Node API"}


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
    outgoing = urllib.request.Request(target, data=await request.body() or None, headers=headers, method=request.method)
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
