"""Loopback companion API. Accepted jobs belong to SQLite, never to HTTP tasks."""

import hashlib
import json
import os
import sqlite3
import subprocess
import sys
from urllib.parse import urlparse

from fastapi import FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from langgraph.checkpoint.sqlite import SqliteSaver
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .agent_planning import (
    AgentPlanningError,
    EngineeringAgentPlan,
    PlanMode,
    plan_engineering,
)
from .config import Settings, digest
from .customer_deliverables import get_deliverable, list_deliverables
from .models import (
    EngineeringDesign,
    ExportReviewRequest,
    PromptAssessment,
    PromptRequest,
    ReviewedRunCreate,
    RunCreate,
    RunEvent,
    RunRecord,
    RunReviewPlan,
    SkillManifest,
)
from .registry import Registry, verify_snapshot
from .store import Conflict, Store
from .supplier_bom import API_KEY_ENV, SupplierUnavailable, observe_bom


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

    @app.post("/agent-plans", response_model=EngineeringAgentPlan)
    def agent_plan(body: PromptRequest, mode: PlanMode = "local"):
        try:
            return plan_engineering(body, settings.root, mode=mode)
        except AgentPlanningError as error:
            raise HTTPException(error.status_code, str(error)) from error

    @app.get("/specialty-simulators")
    def specialty_simulators():
        try:
            result = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    str(settings.root / "scripts/engineering/specialty_simulations.py"),
                    "doctor",
                ],
                cwd=settings.root,
                capture_output=True,
                check=True,
                timeout=5,
            )
            return json.loads(result.stdout)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            raise HTTPException(
                503, "Specialty simulator inventory is unavailable"
            ) from error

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

    def checked_bundle(body):
        try:
            return registry.bundle(body)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error

    def new_run(body, response, key, reviewer, input_hash):
        bundle = checked_bundle(body)
        if digest(bundle) != input_hash:
            raise Conflict(
                "The review plan has changed. Request and review the current plan."
            )
        run, created = store.create(
            body.model_dump(mode="json"), bundle, key, reviewer=reviewer
        )
        response.status_code = 202 if created else 200
        return run

    @app.post("/reviews/plan", response_model=RunReviewPlan)
    def review_plan(body: RunCreate):
        native_action = (
            "Create a new KiCad schematic and route a two-layer PCB in the run workspace."
            if body.skill_id == "stm32-sensor-control"
            else "Use the pinned STM32 reference schematic, board and component list."
        )
        return {
            "input_hash": digest(checked_bundle(body)),
            "design_revision": body.design.revision,
            "actions": [
                native_action,
                "Run electrical and design rule checks, simulate the circuit, build firmware, and generate the enclosure.",
                "Prepare review evidence and hold the native files and manufacturing package for export approval.",
            ],
        }

    @app.post("/reviews/runs", response_model=RunRecord, status_code=202)
    def create_reviewed_run(
        body: ReviewedRunCreate,
        response: Response,
        idempotency_key: str | None = Header(
            default=None, max_length=128, pattern=r"^[A-Za-z0-9_.:-]+$"
        ),
    ):
        return new_run(
            body.run, response, idempotency_key, body.reviewer, body.input_hash
        )

    @app.post("/runs/{run_id}/export-review", response_model=RunRecord)
    def approve_export(run_id: str, body: ExportReviewRequest):
        return store.approve_export(run_id, body)

    @app.post("/runs/{run_id}/supplier-bom")
    def supplier_bom(run_id: str, boards: int = Query(default=1, ge=1, le=10000)):
        run = store.get(run_id)
        if (
            run["skill_id"] != "stm32-sensor-control"
            or run["status"] != "succeeded"
            or run["review"] is None
        ):
            raise Conflict(
                "Supplier lookup requires a successful reviewed STM32 design"
            )
        try:
            snapshot = verify_snapshot(
                settings.data / "runs" / run_id / "inputs", run["input_hash"]
            )
        except (OSError, ValueError) as error:
            raise Conflict(
                "The accepted input snapshot could not be verified"
            ) from error
        design = snapshot["request"]["design"]
        try:
            return observe_bom(
                design["parts"],
                design_revision=run["design_revision"],
                api_key=os.environ.get(API_KEY_ENV, ""),
                board_quantity=boards,
            )
        except SupplierUnavailable as error:
            raise HTTPException(503, error.reason) from error

    @app.post("/runs", status_code=409)
    def reject_unreviewed_run(body: RunCreate):
        checked_bundle(body)
        raise Conflict(
            "Review the current plan and approve generation via /reviews/runs"
        )

    @app.get("/runs", response_model=list[RunRecord])
    def list_runs(limit: int = Query(default=30, ge=1, le=100)):
        return store.list(limit)

    @app.get("/runs/{run_id}", response_model=RunRecord)
    def run_status(run_id: str):
        return store.get(run_id)

    @app.get("/runs/{run_id}/deliverables")
    def customer_delivery(run_id: str):
        return list_deliverables(store, run_id)

    @app.get("/runs/{run_id}/deliverables/{role}")
    def customer_download(run_id: str, role: str):
        payload, filename = get_deliverable(store, run_id, role)
        return Response(
            payload,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "ETag": '"' + hashlib.sha256(payload).hexdigest() + '"',
            },
        )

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
