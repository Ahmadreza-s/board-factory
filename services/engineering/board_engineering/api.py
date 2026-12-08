"""Loopback companion API. Accepted jobs belong to SQLite, never to HTTP tasks."""

import json
import sqlite3
from urllib.parse import urlparse

from fastapi import FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from langgraph.checkpoint.sqlite import SqliteSaver
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .config import Settings
from .models import (
    EngineeringDesign,
    PromptAssessment,
    PromptRequest,
    RunCreate,
    RunEvent,
    RunRecord,
    SkillManifest,
)
from .registry import Registry
from .store import Conflict, Store


def create_app(settings=None):
    settings = settings or Settings.from_env()
    store, registry = Store(settings), Registry(settings.root)
    app = FastAPI(title="Board Factory Engineering", version=__version__)
    app.state.store = store
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"]
    )

    @app.middleware("http")
    async def local_boundary(request: Request, call_next):
        origin = request.headers.get("origin")
        if origin and urlparse(origin).hostname not in ("127.0.0.1", "localhost"):
            return JSONResponse(
                {"detail": "Only local workbench origins are supported"},
                status_code=403,
            )
        if request.method in ("POST", "PUT", "PATCH"):
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 2 * 1024 * 1024:
                    return JSONResponse(
                        {"detail": "Request exceeds 2 MiB"}, status_code=413
                    )
            request._body = bytes(body)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(KeyError)
    async def missing(_request, _error):
        return JSONResponse({"detail": "Run or artifact not found"}, status_code=404)

    @app.exception_handler(Conflict)
    async def conflict(_request, error):
        return JSONResponse({"detail": str(error)}, status_code=409)

    @app.get("/health")
    def health():
        return {
            "status": "ready",
            "version": __version__,
            "execution": "separate-worker",
            "engineering_approved": False,
        }

    @app.get("/skills", response_model=list[SkillManifest])
    def skills():
        return [registry.skill(), registry.skill("stm32-sensor-control")]

    @app.get("/pilot-profile")
    def profile():
        from .intake import EXAMPLE_PROMPT

        return {
            **json.loads(
                (settings.root / "engineering/pilot-profile.json").read_text()
            ),
            "example_prompt": EXAMPLE_PROMPT,
        }

    @app.post("/intake", response_model=PromptAssessment)
    def intake(body: PromptRequest):
        from .intake import assess

        return assess(body, settings.root)

    @app.get("/fixtures/stm32f030k6-reference", response_model=EngineeringDesign)
    def fixture():
        return registry.fixture()

    @app.get("/contracts")
    def contracts():
        return json.loads(
            (
                settings.root / "engineering/contracts/engineering.schema.json"
            ).read_text()
        )

    @app.post("/runs", response_model=RunRecord, status_code=202)
    def create_run(
        body: RunCreate,
        response: Response,
        idempotency_key: str | None = Header(
            default=None, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$"
        ),
    ):
        try:
            bundle = registry.bundle(body)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        run, created = store.create(
            body.model_dump(mode="json"), bundle, idempotency_key
        )
        response.status_code = 202 if created else 200
        return run

    @app.get("/runs", response_model=list[RunRecord])
    def list_runs(limit: int = Query(default=30, ge=1, le=100)):
        return store.list(limit)

    @app.get("/runs/{run_id}", response_model=RunRecord)
    def run_status(run_id: str):
        return store.get(run_id)

    @app.get("/runs/{run_id}/events", response_model=list[RunEvent])
    def events(
        run_id: str,
        after: int = Query(default=0, ge=0),
        limit: int = Query(default=200, ge=1, le=500),
    ):
        return store.events(run_id, after, limit)

    @app.post("/runs/{run_id}/cancel", response_model=RunRecord)
    def cancel(run_id: str):
        return store.cancel(run_id)

    @app.post("/runs/{run_id}/resume", response_model=RunRecord, status_code=202)
    def resume(run_id: str):
        return store.resume(run_id)

    @app.get("/runs/{run_id}/artifacts")
    def artifacts(run_id: str):
        return store.get(run_id)["artifacts"]

    @app.get("/runs/{run_id}/artifacts/{artifact_id}")
    def download(run_id: str, artifact_id: str):
        path, item = store.artifact(run_id, artifact_id)
        # Always attachment: generated HTML/SVG is evidence, not application code.
        return FileResponse(
            path,
            filename=path.name,
            media_type=item["media_type"],
            headers={"ETag": '"' + item["sha256"] + '"'},
        )

    @app.get("/runs/{run_id}/checkpoints")
    def checkpoints(run_id: str):
        run = store.get(run_id)
        path = settings.data / "checkpoints.sqlite3"
        if not path.exists():
            return []
        records = []
        with sqlite3.connect(path, check_same_thread=False, timeout=30) as db:
            saver = SqliteSaver(db)
            for attempt in run["attempts"]:
                for checkpoint in saver.list(
                    {"configurable": {"thread_id": attempt["id"]}}, limit=50
                ):
                    state = checkpoint.checkpoint.get("channel_values", {})
                    records.append(
                        {
                            "attempt_id": attempt["id"],
                            "id": checkpoint.checkpoint["id"],
                            "created_at": checkpoint.checkpoint["ts"],
                            "input_hash": state.get("input_hash"),
                            "completed": state.get("completed", []),
                        }
                    )
        return records

    return app
