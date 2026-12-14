"""Standalone project-centered application API; no legacy app is mounted here."""

import csv
import hashlib
import hmac
import os
import sys
from urllib.parse import urlparse

from board_engineering.agent_planning import AgentPlanningError
from board_engineering.customer_deliverables import get_deliverable, list_deliverables
from board_engineering.models import ExportReviewRequest, RunEvent, SkillManifest
from board_engineering.registry import Registry, verify_snapshot
from board_engineering.store import Conflict
from board_engineering.supplier_bom import API_KEY_ENV, SupplierUnavailable, observe_bom
from fastapi import FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__
from .application import assess_project, plan_project, start_run
from .capabilities import inspect_capabilities
from .models import (
    DeliverableList,
    LabCapabilities,
    LabPlan,
    LabPreviews,
    LabRun,
    PlanRequest,
    Project,
    ProjectCreate,
    ProjectRevision,
    ProjectSummary,
    ProjectTemplate,
    ProjectUpdate,
    RunApproval,
    SchematicRegions,
    TemplateProjectCreate,
)
from .previews import get_preview, list_previews, schematic_regions
from .settings import LabSettings
from .store import LabStore
from .templates import reviewed_templates, template_project

KEY_OPTIONS = {"default": None, "max_length": 128, "pattern": r"^[A-Za-z0-9_.:-]+$"}


def create_app(settings=None):
    settings = settings or LabSettings.from_env()
    store = LabStore(settings)
    app = FastAPI(title="ONYXUN Electronics Lab", version=__version__)
    app.state.lab = store
    app.state.store = store
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts)
    )

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        if settings.token:
            supplied = request.headers.get("authorization", "")
            value = supplied[7:] if supplied[:7].casefold() == "bearer " else ""
            if not hmac.compare_digest(value.encode(), settings.token.encode()):
                return JSONResponse(
                    {"detail": "A valid application bearer token is required"},
                    status_code=401,
                    headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"},
                )
        origin = request.headers.get("origin")
        if origin:
            allowed = (
                origin in settings.allowed_origins
                if settings.allowed_origins
                else urlparse(origin).hostname in ("127.0.0.1", "localhost", "::1")
            )
            if not allowed:
                return JSONResponse(
                    {"detail": "This application origin is not allowed"},
                    status_code=403,
                )
        if request.method in ("POST", "PATCH", "PUT"):
            body = bytearray()
            async for chunk in request.stream():
                body.extend(chunk)
                if len(body) > 2 * 1024 * 1024:
                    return JSONResponse(
                        {"detail": "Application requests are limited to 2 MiB"},
                        status_code=413,
                    )
            request._body = bytes(body)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(KeyError)
    async def missing(_request, _error):
        return JSONResponse(
            {"detail": "Project, linked run or artifact was not found"}, status_code=404
        )

    @app.exception_handler(Conflict)
    async def conflict(_request, error):
        return JSONResponse({"detail": str(error)}, status_code=409)

    @app.exception_handler(AgentPlanningError)
    async def planning_error(_request, error):
        return JSONResponse({"detail": str(error)}, status_code=error.status_code)

    @app.get("/health")
    def health():
        return {
            "status": "ready",
            "app": "ONYXUN Electronics Lab",
            "version": __version__,
        }

    @app.get("/capabilities", response_model=LabCapabilities)
    def capabilities():
        return inspect_capabilities(settings)

    @app.get("/skills", response_model=list[SkillManifest])
    def skills():
        try:
            return [Registry(settings.root).skill("stm32-sensor-control")]
        except (OSError, ValueError) as error:
            raise HTTPException(
                503, "The reviewed STM32 product skill could not be verified"
            ) from error

    @app.get("/project-templates", response_model=list[ProjectTemplate])
    def templates():
        try:
            return reviewed_templates(settings.root)
        except (OSError, ValueError) as error:
            raise HTTPException(
                503, "The curated project templates could not be verified"
            ) from error

    @app.post(
        "/project-templates/{template_id}/projects",
        response_model=Project,
        status_code=201,
    )
    def create_from_template(
        template_id: str,
        response: Response,
        body: TemplateProjectCreate | None = None,
        idempotency_key: str | None = Header(**KEY_OPTIONS),
    ):
        try:
            project_body = template_project(
                settings.root, template_id, body.title if body else None
            )
        except (OSError, ValueError) as error:
            raise HTTPException(
                503, "The curated project template could not be verified"
            ) from error
        project, created = store.create(project_body, idempotency_key)
        response.status_code = 201 if created else 200
        return project

    @app.get("/projects", response_model=list[ProjectSummary])
    def projects(limit: int = Query(default=100, ge=1, le=200)):
        return store.list(limit)

    @app.post("/projects", response_model=Project, status_code=201)
    def create_project(
        body: ProjectCreate,
        response: Response,
        idempotency_key: str | None = Header(**KEY_OPTIONS),
    ):
        project, created = store.create(body, idempotency_key)
        response.status_code = 201 if created else 200
        return project

    @app.get("/projects/{project_id}", response_model=Project)
    def project(project_id: str):
        return store.get(project_id)

    @app.patch("/projects/{project_id}", response_model=Project)
    def revise_project(project_id: str, body: ProjectUpdate):
        return store.revise(project_id, body)

    @app.get("/projects/{project_id}/revisions", response_model=list[ProjectRevision])
    def revisions(project_id: str):
        return store.revisions(project_id)

    @app.post("/projects/{project_id}/assess")
    def assessment(project_id: str):
        return assess_project(store, project_id)

    @app.post("/projects/{project_id}/plan", response_model=LabPlan)
    def plan(project_id: str, body: PlanRequest | None = None):
        body = body or PlanRequest()
        return plan_project(store, project_id, body.mode, body.timeout_seconds)

    @app.post("/projects/{project_id}/runs", response_model=LabRun, status_code=202)
    def generate(
        project_id: str,
        body: RunApproval,
        response: Response,
        idempotency_key: str | None = Header(**KEY_OPTIONS),
    ):
        run, created = start_run(store, project_id, body, idempotency_key)
        response.status_code = 202 if created else 200
        return run

    @app.get("/runs/{run_id}", response_model=LabRun)
    def get_run(run_id: str):
        return store.run(run_id)

    @app.get("/runs/{run_id}/brief", response_model=ProjectRevision)
    def run_brief(run_id: str):
        return store.brief_for_run(run_id)

    @app.get("/runs/{run_id}/plan", response_model=LabPlan)
    def run_plan(run_id: str):
        return store.plan_for_run(run_id)

    @app.get("/runs/{run_id}/events", response_model=list[RunEvent])
    def events(
        run_id: str,
        after: int = Query(default=0, ge=0),
        limit: int = Query(default=200, ge=1, le=500),
    ):
        store.run(run_id)
        return store.engine.events(run_id, after, limit)

    @app.post("/runs/{run_id}/cancel", response_model=LabRun)
    def cancel(run_id: str):
        store.run(run_id)
        store.engine.cancel(run_id)
        return store.run(run_id)

    @app.post("/runs/{run_id}/resume", response_model=LabRun)
    def resume(run_id: str):
        store.run(run_id)
        store.engine.resume(run_id)
        return store.run(run_id)

    @app.post("/runs/{run_id}/export-review", response_model=LabRun)
    def export_review(run_id: str, body: ExportReviewRequest):
        store.run(run_id)
        store.engine.approve_export(run_id, body)
        return store.run(run_id)

    @app.get("/runs/{run_id}/deliverables", response_model=DeliverableList)
    def delivery(run_id: str):
        store.run(run_id)
        return list_deliverables(store.engine, run_id)

    @app.get("/runs/{run_id}/deliverables/{role}")
    def delivery_file(run_id: str, role: str):
        store.run(run_id)
        payload, filename = get_deliverable(store.engine, run_id, role)
        return Response(
            payload,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "ETag": '"' + hashlib.sha256(payload).hexdigest() + '"',
            },
        )

    @app.get("/runs/{run_id}/artifacts/{artifact_id}")
    def artifact(run_id: str, artifact_id: str):
        store.run(run_id)
        path, item = store.engine.artifact(run_id, artifact_id)
        return FileResponse(
            path,
            media_type=item["media_type"],
            filename=path.name,
            headers={"ETag": '"' + item["sha256"] + '"'},
        )

    @app.get("/runs/{run_id}/previews", response_model=LabPreviews)
    def previews(run_id: str):
        return list_previews(store, run_id)

    @app.get(
        "/runs/{run_id}/previews/schematic/regions", response_model=SchematicRegions
    )
    def regions(run_id: str):
        value = schematic_regions(store, store.run(run_id))
        if value is None:
            raise HTTPException(404, "This run has no indexed schematic regions")
        response = JSONResponse(value.model_dump(mode="json"))
        response.headers["ETag"] = '"' + hashlib.sha256(response.body).hexdigest() + '"'
        response.headers["X-Lab-Preview"] = "inspection-only"
        return response

    @app.get("/runs/{run_id}/previews/{kind}")
    def preview(run_id: str, kind: str):
        payload, item, media = get_preview(store, run_id, kind)
        return Response(
            payload,
            media_type=media,
            headers={
                "ETag": '"' + item.sha256 + '"',
                "X-Lab-Preview": "inspection-only",
                "Content-Disposition": "inline",
            },
        )

    @app.post("/runs/{run_id}/supplier-bom")
    def suppliers(run_id: str, boards: int = Query(default=1, ge=1, le=10000)):
        run = store.run(run_id)
        if run.status != "succeeded":
            raise Conflict("Supplier observations require a successful project run")
        try:
            bundle = verify_snapshot(
                settings.engine.data / "runs" / run_id / "inputs", run.input_hash
            )
            return observe_bom(
                bundle["request"]["design"]["parts"],
                design_revision=run.design_revision,
                api_key=os.environ.get(API_KEY_ENV, ""),
                board_quantity=boards,
            )
        except SupplierUnavailable as error:
            raise HTTPException(503, error.reason) from error
        except (OSError, ValueError) as error:
            raise Conflict(
                "The accepted project snapshot could not be verified"
            ) from error

    @app.get("/library/candidates")
    def candidates(
        q: str = Query(min_length=1, max_length=120),
        kind: str | None = Query(default=None, pattern=r"^(symbol|footprint)$"),
        limit: int = Query(default=20, ge=1, le=50),
    ):
        name = os.environ.get("BOARD_FACTORY_CHILABOARD_CSV")
        if not name:
            raise HTTPException(
                503,
                "Configure a reviewed local ChilaBoard CSV to search external candidates",
            )
        from pathlib import Path

        path = Path(name)
        if not path.is_file() or path.stat().st_size > 20 * 1024 * 1024:
            raise HTTPException(
                503, "The configured candidate catalog is unavailable or exceeds 20 MiB"
            )
        payload = path.read_bytes()
        fingerprint = hashlib.sha256(payload).hexdigest()
        expected = os.environ.get("BOARD_FACTORY_CHILABOARD_SHA256")
        if expected and expected != fingerprint:
            raise HTTPException(
                503, "The configured catalog differs from its reviewed SHA-256"
            )
        sys.path.insert(0, str(settings.root / "scripts/engineering"))
        from search_chilaboard import load_catalog, search

        try:
            records, encoding, rejected = load_catalog(payload)
            matches = search(records, q, kind)
        except (ValueError, UnicodeError, csv.Error) as error:
            raise HTTPException(
                422, "The reviewed candidate catalog could not be searched"
            ) from error
        return {
            "status": "candidates_only",
            "query": q,
            "source": {
                "filename": path.name,
                "sha256": fingerprint,
                "encoding": encoding,
                "catalog_records": len(records),
                "rejected_source_lines": rejected,
            },
            "match_count": len(matches),
            "results": matches[:limit],
            "controlled_library_changed": False,
        }

    return app
