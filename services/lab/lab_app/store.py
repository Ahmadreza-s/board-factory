"""Project revisions and native acceptance share one durable SQLite transaction."""

from __future__ import annotations

import json
import uuid
from contextlib import contextmanager
from contextvars import ContextVar

from board_engineering.config import canonical, digest, now
from board_engineering.models import PromptAssessment
from board_engineering.store import Conflict
from board_engineering.store import Store as EngineStore

from .models import (
    LabPlan,
    LabRun,
    Project,
    ProjectCreate,
    ProjectRevision,
    ProjectSummary,
    ProjectUpdate,
)

_acceptance: ContextVar[dict | None] = ContextVar("lab_acceptance", default=None)


class ProjectEngineStore(EngineStore):
    """Add a project link before the native acceptance transaction commits.

    The engine owns queue/snapshot creation. A context-local, transaction-tail hook
    verifies the still-current project revision and binds the queued run atomically.
    It never calls the legacy application API or commits a second database.
    """

    @contextmanager
    def connect(self, write=False):
        with super().connect(write=write) as db:
            yield db
            context = _acceptance.get()
            if not write or context is None:
                return
            project = db.execute(
                "SELECT version FROM lab_projects WHERE id=?", (context["project_id"],)
            ).fetchone()
            if project is None or project["version"] != context["version"]:
                raise Conflict(
                    "The project brief changed during generation approval; review its latest version"
                )
            brief = db.execute(
                "SELECT plan_id FROM lab_briefs WHERE project_id=? AND version=?",
                (context["project_id"], context["version"]),
            ).fetchone()
            if brief is None or brief["plan_id"] != context["plan_id"]:
                raise Conflict("The project plan changed during generation approval")
            plan = db.execute(
                "SELECT input_hash FROM lab_plans WHERE id=?", (context["plan_id"],)
            ).fetchone()
            run = db.execute(
                "SELECT id,input_hash FROM runs WHERE idempotency_key=?",
                (context["engine_key"],),
            ).fetchone()
            if plan is None or run is None or run["input_hash"] != plan["input_hash"]:
                raise Conflict(
                    "The native run no longer matches the reviewed project plan"
                )
            existing = db.execute(
                "SELECT project_id,project_version,plan_id FROM lab_run_links WHERE run_id=?",
                (run["id"],),
            ).fetchone()
            identity = (context["project_id"], context["version"], context["plan_id"])
            if existing is not None and tuple(existing) != identity:
                raise Conflict(
                    "Run identity is already bound to another project revision"
                )
            if existing is None:
                db.execute(
                    "INSERT INTO lab_run_links(run_id,project_id,project_version,plan_id) VALUES (?,?,?,?)",
                    (run["id"], *identity),
                )
                self.event(
                    db,
                    run["id"],
                    None,
                    "project_bound",
                    f"Accepted project {context['project_id']} brief version {context['version']}",
                )
            db.execute(
                "UPDATE lab_projects SET updated_at=? WHERE id=?",
                (now(), context["project_id"]),
            )

    def create_bound(
        self, request, bundle, *, project_id, version, plan_id, key, reviewer
    ):
        token = _acceptance.set(
            {
                "project_id": project_id,
                "version": version,
                "plan_id": plan_id,
                "engine_key": key,
            }
        )
        try:
            return super().create(request, bundle, key, reviewer=reviewer)
        finally:
            _acceptance.reset(token)


class LabStore:
    def __init__(self, settings):
        self.settings = settings
        self.engine = ProjectEngineStore(settings.engine)
        with self.engine.connect(write=True) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS lab_metadata (version INTEGER PRIMARY KEY);
                INSERT OR IGNORE INTO lab_metadata VALUES(1);
                CREATE TABLE IF NOT EXISTS lab_projects(
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, version INTEGER NOT NULL,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    creation_key TEXT UNIQUE, creation_hash TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS lab_briefs(
                    project_id TEXT NOT NULL REFERENCES lab_projects(id), version INTEGER NOT NULL,
                    title TEXT NOT NULL, request TEXT NOT NULL, request_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL, assessment TEXT, plan_id TEXT,
                    PRIMARY KEY(project_id,version)
                );
                CREATE TABLE IF NOT EXISTS lab_plans(
                    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES lab_projects(id),
                    version INTEGER NOT NULL, input_hash TEXT, payload TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(project_id,version) REFERENCES lab_briefs(project_id,version)
                );
                CREATE TABLE IF NOT EXISTS lab_run_links(
                    run_id TEXT PRIMARY KEY REFERENCES runs(id),
                    project_id TEXT NOT NULL, project_version INTEGER NOT NULL,
                    plan_id TEXT NOT NULL REFERENCES lab_plans(id),
                    FOREIGN KEY(project_id,project_version) REFERENCES lab_briefs(project_id,version)
                );
                CREATE INDEX IF NOT EXISTS lab_runs_project ON lab_run_links(project_id,project_version);
            """)
            if [r[0] for r in db.execute("SELECT version FROM lab_metadata")] != [1]:
                raise RuntimeError("Unsupported lab project database version")

    def create(self, body: ProjectCreate, key=None):
        payload = body.model_dump(mode="json")
        fingerprint = digest(payload)
        with self.engine.connect(write=True) as db:
            previous = (
                db.execute(
                    "SELECT id,creation_hash FROM lab_projects WHERE creation_key=?",
                    (key,),
                ).fetchone()
                if key
                else None
            )
            if previous:
                if previous["creation_hash"] != fingerprint:
                    raise Conflict(
                        "Project idempotency key belongs to a different brief"
                    )
                project_id, created = previous["id"], False
            else:
                project_id, created, stamp = uuid.uuid4().hex, True, now()
                db.execute(
                    "INSERT INTO lab_projects(id,title,version,created_at,updated_at,creation_key,creation_hash) VALUES (?,?,1,?,?,?,?)",
                    (project_id, body.title, stamp, stamp, key, fingerprint),
                )
                request = body.request.model_dump(mode="json")
                db.execute(
                    "INSERT INTO lab_briefs(project_id,version,title,request,request_hash,created_at) VALUES (?,1,?,?,?,?)",
                    (
                        project_id,
                        body.title,
                        canonical(request),
                        digest(request),
                        stamp,
                    ),
                )
        return self.get(project_id), created

    def _read(self, project_id):
        with self.engine.connect() as db:
            row = db.execute(
                "SELECT p.*,b.request,b.assessment,b.plan_id,b.request_hash FROM lab_projects p JOIN lab_briefs b ON b.project_id=p.id AND b.version=p.version WHERE p.id=?",
                (project_id,),
            ).fetchone()
            if row is None:
                raise KeyError(project_id)
            result = dict(row)
            result["request"] = json.loads(row["request"])
            result["assessment"] = (
                json.loads(row["assessment"]) if row["assessment"] else None
            )
            plan = (
                db.execute(
                    "SELECT payload FROM lab_plans WHERE id=?", (row["plan_id"],)
                ).fetchone()
                if row["plan_id"]
                else None
            )
            result["plan"] = json.loads(plan["payload"]) if plan else None
            links = [
                dict(r)
                for r in db.execute(
                    "SELECT run_id,project_id,project_version,plan_id FROM lab_run_links WHERE project_id=? ORDER BY rowid DESC",
                    (project_id,),
                )
            ]
        result["runs"] = [
            self._wrap(self.engine.get(link["run_id"]), link) for link in links
        ]
        return result

    @staticmethod
    def _wrap(run, link):
        return LabRun.model_validate(
            {
                **run,
                "project_id": link["project_id"],
                "project_version": link["project_version"],
            }
        )

    def get(self, project_id):
        value = self._read(project_id)
        current = next(
            (r for r in value["runs"] if r.project_version == value["version"]), None
        )
        state = (
            current.status
            if current
            else (value["assessment"]["status"] if value["assessment"] else "draft")
        )
        return Project.model_validate(
            {
                **{
                    k: value[k]
                    for k in (
                        "id",
                        "title",
                        "version",
                        "created_at",
                        "updated_at",
                        "request",
                        "assessment",
                        "plan",
                        "runs",
                    )
                },
                "kind": (
                    "reference_design"
                    if any(
                        document.get("id") == "neo-reference-design-basis"
                        for document in value["request"].get("documents", [])
                    )
                    else "source_study"
                    if any(
                        document.get("id") == "neo-x2-wifi-source"
                        for document in value["request"].get("documents", [])
                    )
                    else "board"
                ),
                "state": state,
                "latest_run_id": value["runs"][0].id if value["runs"] else None,
            }
        )

    def list(self, limit=100):
        with self.engine.connect() as db:
            ids = [
                r[0]
                for r in db.execute(
                    "SELECT id FROM lab_projects ORDER BY updated_at DESC,id LIMIT ?",
                    (limit,),
                )
            ]
        return [
            ProjectSummary.model_validate(
                self.get(id).model_dump(
                    mode="json", exclude={"request", "assessment", "plan", "runs"}
                )
            )
            for id in ids
        ]

    def revise(self, project_id, body: ProjectUpdate):
        with self.engine.connect(write=True) as db:
            project = db.execute(
                "SELECT * FROM lab_projects WHERE id=?", (project_id,)
            ).fetchone()
            if project is None:
                raise KeyError(project_id)
            if project["version"] != body.version:
                raise Conflict(
                    "The project changed in another session; reload before saving the brief"
                )
            current = db.execute(
                "SELECT request FROM lab_briefs WHERE project_id=? AND version=?",
                (project_id, body.version),
            ).fetchone()
            request = canonical(body.request.model_dump(mode="json"))
            if current["request"] != request or project["title"] != body.title:
                version, stamp = body.version + 1, now()
                db.execute(
                    "INSERT INTO lab_briefs(project_id,version,title,request,request_hash,created_at) VALUES (?,?,?,?,?,?)",
                    (
                        project_id,
                        version,
                        body.title,
                        request,
                        digest(body.request.model_dump(mode="json")),
                        stamp,
                    ),
                )
                db.execute(
                    "UPDATE lab_projects SET title=?,version=?,updated_at=? WHERE id=?",
                    (body.title, version, stamp, project_id),
                )
        return self.get(project_id)

    def revisions(self, project_id):
        self.get(project_id)
        with self.engine.connect() as db:
            rows = db.execute(
                "SELECT project_id,version,title,request,request_hash,created_at FROM lab_briefs WHERE project_id=? ORDER BY version DESC",
                (project_id,),
            ).fetchall()
            return [
                ProjectRevision.model_validate(
                    {**dict(r), "request": json.loads(r["request"])}
                )
                for r in rows
            ]

    def cache_assessment(self, project_id, version, assessment: PromptAssessment):
        with self.engine.connect(write=True) as db:
            current = db.execute(
                "SELECT version FROM lab_projects WHERE id=?", (project_id,)
            ).fetchone()
            if current is None:
                raise KeyError(project_id)
            if current["version"] != version:
                raise Conflict(
                    "The brief changed during assessment; check the current revision"
                )
            db.execute(
                "UPDATE lab_briefs SET assessment=? WHERE project_id=? AND version=?",
                (canonical(assessment.model_dump(mode="json")), project_id, version),
            )
        return assessment

    def save_plan(self, plan: LabPlan):
        with self.engine.connect(write=True) as db:
            current = db.execute(
                "SELECT version FROM lab_projects WHERE id=?", (plan.project_id,)
            ).fetchone()
            if current is None or current["version"] != plan.version:
                raise Conflict(
                    "The brief changed during planning; review the current revision"
                )
            db.execute(
                "INSERT INTO lab_plans(id,project_id,version,input_hash,payload,created_at) VALUES (?,?,?,?,?,?)",
                (
                    plan.id,
                    plan.project_id,
                    plan.version,
                    plan.input_hash,
                    canonical(plan.model_dump(mode="json")),
                    plan.created_at,
                ),
            )
            db.execute(
                "UPDATE lab_briefs SET plan_id=?,assessment=? WHERE project_id=? AND version=?",
                (
                    plan.id,
                    canonical(plan.assessment.model_dump(mode="json")),
                    plan.project_id,
                    plan.version,
                ),
            )
        return plan

    def run(self, run_id):
        with self.engine.connect() as db:
            link = db.execute(
                "SELECT * FROM lab_run_links WHERE run_id=?", (run_id,)
            ).fetchone()
            if link is None:
                raise KeyError(run_id)
        return self._wrap(self.engine.get(run_id), link)

    def plan_for_run(self, run_id):
        self.run(run_id)
        with self.engine.connect() as db:
            row = db.execute(
                "SELECT payload FROM lab_plans JOIN lab_run_links ON lab_run_links.plan_id=lab_plans.id WHERE run_id=?",
                (run_id,),
            ).fetchone()
        return LabPlan.model_validate_json(row["payload"])

    def brief_for_run(self, run_id):
        run = self.run(run_id)
        return next(
            b
            for b in self.revisions(run.project_id)
            if b.version == run.project_version
        )
