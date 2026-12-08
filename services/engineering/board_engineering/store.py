"""SQLite queue with transactional claims, expiring leases and fenced publication."""

from __future__ import annotations

import json
import mimetypes
import shutil
import sqlite3
import time
import uuid
from contextlib import contextmanager

from .config import Settings, canonical, digest, file_hash, now, write_json
from .models import SkillOutput


class Conflict(ValueError):
    pass


class LeaseLost(RuntimeError):
    pass


class Store:
    def __init__(self, settings: Settings):
        self.settings = settings
        settings.data.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS metadata (version INTEGER PRIMARY KEY);
                INSERT OR IGNORE INTO metadata VALUES (1);
                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY, status TEXT NOT NULL, skill_id TEXT NOT NULL,
                    design_id TEXT NOT NULL, design_revision TEXT NOT NULL,
                    input_hash TEXT NOT NULL, request TEXT NOT NULL, max_attempts INTEGER NOT NULL,
                    idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                    stage TEXT, error TEXT, result TEXT, current_attempt TEXT,
                    lease_token TEXT, lease_until REAL
                );
                CREATE TABLE IF NOT EXISTS attempts (
                    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
                    number INTEGER NOT NULL, status TEXT NOT NULL, worker_id TEXT NOT NULL,
                    started_at TEXT NOT NULL, finished_at TEXT, input_hash TEXT NOT NULL,
                    error TEXT, UNIQUE(run_id, number)
                );
                CREATE TABLE IF NOT EXISTS events (
                    sequence INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(id),
                    attempt_id TEXT, kind TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS artifacts (
                    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
                    attempt_id TEXT NOT NULL REFERENCES attempts(id), path TEXT NOT NULL,
                    bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, media_type TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS events_run ON events(run_id, sequence);
                CREATE INDEX IF NOT EXISTS runs_queue ON runs(status, created_at);
            """)
            if [r[0] for r in db.execute("SELECT version FROM metadata")] != [1]:
                raise RuntimeError("Unsupported engineering database version")

    @contextmanager
    def connect(self, write=False):
        db = sqlite3.connect(self.settings.database, timeout=30)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def event(db, run_id, attempt_id, kind, message):
        db.execute(
            "INSERT INTO events(run_id,attempt_id,kind,message,created_at) VALUES (?,?,?,?,?)",
            (run_id, attempt_id, kind, message[:4000], now()),
        )

    def create(self, request, bundle, key=None):
        fingerprint = digest(bundle)
        run_id = uuid.uuid4().hex
        destination = self.settings.data / "runs" / run_id / "inputs"
        try:
            with self.connect(write=True) as db:
                if key:
                    previous = db.execute(
                        "SELECT id,input_hash FROM runs WHERE idempotency_key=?", (key,)
                    ).fetchone()
                    if previous:
                        if previous["input_hash"] != fingerprint:
                            raise Conflict(
                                "Idempotency key already belongs to different inputs"
                            )
                        return self.get(previous["id"]), False
                destination.mkdir(parents=True)
                for item in bundle["files"]:
                    source = self.settings.root / item["path"]
                    target = destination / item["path"]
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(source, target)
                    if file_hash(target) != item["sha256"]:
                        raise Conflict(
                            "Source changed during snapshot creation; retry with a new input snapshot"
                        )
                write_json(destination / "bundle.json", bundle)
                write_json(destination / "design.json", request["design"])
                stamp = now()
                db.execute(
                    """INSERT INTO runs(id,status,skill_id,design_id,design_revision,input_hash,request,
                    max_attempts,idempotency_key,created_at,updated_at) VALUES (?,'queued',?,?,?,?,?,?,?,?,?)""",
                    (
                        run_id,
                        request["skill_id"],
                        request["design"]["id"],
                        request["design"]["revision"],
                        fingerprint,
                        canonical(request),
                        bundle["skill"]["max_attempts"],
                        key,
                        stamp,
                        stamp,
                    ),
                )
                self.event(
                    db,
                    run_id,
                    None,
                    "accepted",
                    "Inputs frozen; waiting for an engineering worker",
                )
        except BaseException:
            if destination.parent.exists():
                shutil.rmtree(destination.parent)
            raise
        return self.get(run_id), True

    def get(self, run_id):
        with self.connect() as db:
            row = db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise KeyError(run_id)
            value = {
                k: row[k]
                for k in (
                    "id",
                    "status",
                    "skill_id",
                    "design_id",
                    "design_revision",
                    "input_hash",
                    "created_at",
                    "updated_at",
                    "stage",
                    "error",
                )
            }
            value["result"] = json.loads(row["result"]) if row["result"] else None
            value["engineering_approved"] = False
            value["attempts"] = [
                dict(r)
                for r in db.execute(
                    "SELECT id,number,status,worker_id,started_at,finished_at,input_hash,error FROM attempts WHERE run_id=? ORDER BY number",
                    (run_id,),
                )
            ]
            value["artifacts"] = [
                dict(r)
                for r in db.execute(
                    "SELECT id,attempt_id,path,bytes,sha256,media_type FROM artifacts WHERE run_id=? ORDER BY attempt_id,path",
                    (run_id,),
                )
            ]
            return value

    def list(self, limit=30):
        with self.connect() as db:
            ids = [
                r[0]
                for r in db.execute(
                    "SELECT id FROM runs ORDER BY created_at DESC LIMIT ?", (limit,)
                )
            ]
        return [self.get(run_id) for run_id in ids]

    def events(self, run_id, after=0, limit=200):
        self.get(run_id)
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT * FROM events WHERE run_id=? AND sequence>? ORDER BY sequence LIMIT ?",
                    (run_id, after, limit),
                )
            ]

    def cancel(self, run_id):
        with self.connect(write=True) as db:
            row = db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise KeyError(run_id)
            if row["status"] in ("queued", "running"):
                status = "cancelled" if row["status"] == "queued" else "cancelling"
                db.execute(
                    "UPDATE runs SET status=?,updated_at=? WHERE id=?",
                    (status, now(), run_id),
                )
                self.event(
                    db,
                    run_id,
                    row["current_attempt"],
                    "cancellation_requested",
                    "Cancellation requested",
                )
        return self.get(run_id)

    def resume(self, run_id):
        with self.connect(write=True) as db:
            row = db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise KeyError(run_id)
            count = db.execute(
                "SELECT COUNT(*) FROM attempts WHERE run_id=?", (run_id,)
            ).fetchone()[0]
            if (
                row["status"] not in ("failed", "cancelled")
                or count >= row["max_attempts"]
            ):
                raise Conflict(
                    "Only failed/cancelled runs with remaining attempts can resume"
                )
            db.execute(
                "UPDATE runs SET status='queued',stage=NULL,error=NULL,result=NULL,current_attempt=NULL,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=?",
                (now(), run_id),
            )
            self.event(
                db,
                run_id,
                None,
                "resumed",
                "Queued a fresh isolated attempt using the original input snapshot",
            )
        return self.get(run_id)

    def claim(self, worker_id):
        with self.connect(write=True) as db:
            for row in db.execute(
                "SELECT * FROM runs WHERE status IN ('running','cancelling') AND lease_until<?",
                (time.time(),),
            ).fetchall():
                cancelled = row["status"] == "cancelling"
                status = "cancelled" if cancelled else "abandoned"
                error = "Worker lease expired; partial outputs were not published"
                db.execute(
                    "UPDATE attempts SET status=?,finished_at=?,error=? WHERE id=?",
                    (status, now(), error, row["current_attempt"]),
                )
                count = db.execute(
                    "SELECT COUNT(*) FROM attempts WHERE run_id=?", (row["id"],)
                ).fetchone()[0]
                new_status = (
                    "cancelled"
                    if cancelled
                    else ("queued" if count < row["max_attempts"] else "failed")
                )
                db.execute(
                    "UPDATE runs SET status=?,error=?,stage=NULL,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=?",
                    (new_status, error, now(), row["id"]),
                )
                self.event(
                    db, row["id"], row["current_attempt"], "lease_expired", error
                )
            row = db.execute(
                "SELECT * FROM runs WHERE status='queued' ORDER BY created_at,id LIMIT 1"
            ).fetchone()
            if not row:
                return None
            attempt_id, token = uuid.uuid4().hex, uuid.uuid4().hex
            number = (
                db.execute(
                    "SELECT COUNT(*) FROM attempts WHERE run_id=?", (row["id"],)
                ).fetchone()[0]
                + 1
            )
            stamp = now()
            db.execute(
                "INSERT INTO attempts(id,run_id,number,status,worker_id,started_at,input_hash) VALUES (?,?,?,'running',?,?,?)",
                (attempt_id, row["id"], number, worker_id, stamp, row["input_hash"]),
            )
            db.execute(
                "UPDATE runs SET status='running',current_attempt=?,lease_token=?,lease_until=?,updated_at=?,error=NULL WHERE id=?",
                (
                    attempt_id,
                    token,
                    time.time() + self.settings.lease_seconds,
                    stamp,
                    row["id"],
                ),
            )
            self.event(
                db,
                row["id"],
                attempt_id,
                "attempt_started",
                f"Attempt {number} claimed by {worker_id}",
            )
            return {
                "run_id": row["id"],
                "attempt_id": attempt_id,
                "token": token,
                "input_hash": row["input_hash"],
                "request": json.loads(row["request"]),
            }

    @staticmethod
    def owned(db, job):
        row = db.execute(
            "SELECT * FROM runs WHERE id=? AND current_attempt=? AND lease_token=? AND lease_until>? AND status IN ('running','cancelling')",
            (job["run_id"], job["attempt_id"], job["token"], time.time()),
        ).fetchone()
        if not row:
            raise LeaseLost("Attempt no longer owns a live lease")
        return row

    def heartbeat(self, job):
        with self.connect(write=True) as db:
            row = self.owned(db, job)
            db.execute(
                "UPDATE runs SET lease_until=?,updated_at=? WHERE id=?",
                (time.time() + self.settings.lease_seconds, now(), job["run_id"]),
            )
            return row["status"]

    def relinquish(self, job):
        """A graceful worker restart preserves the accepted job for another worker."""
        with self.connect(write=True) as db:
            row = self.owned(db, job)
            count = db.execute(
                "SELECT COUNT(*) FROM attempts WHERE run_id=?", (job["run_id"],)
            ).fetchone()[0]
            cancelled = row["status"] == "cancelling"
            status = (
                "cancelled"
                if cancelled
                else ("queued" if count < row["max_attempts"] else "failed")
            )
            message = "Worker stopped; interrupted outputs quarantined and original inputs retained"
            db.execute(
                "UPDATE attempts SET status=?,finished_at=?,error=? WHERE id=?",
                (
                    "cancelled" if cancelled else "abandoned",
                    now(),
                    message,
                    job["attempt_id"],
                ),
            )
            db.execute(
                "UPDATE runs SET status=?,stage=NULL,lease_token=NULL,lease_until=NULL,error=?,updated_at=? WHERE id=?",
                (status, message, now(), job["run_id"]),
            )
            self.event(db, job["run_id"], job["attempt_id"], "worker_stopped", message)

    def stage(self, job, name, message):
        with self.connect(write=True) as db:
            self.owned(db, job)
            db.execute(
                "UPDATE runs SET stage=?,updated_at=? WHERE id=?",
                (name, now(), job["run_id"]),
            )
            self.event(db, job["run_id"], job["attempt_id"], "stage", message)

    def finish(self, job, status, result=None, error=None, files=()):
        records = []
        for path in files:
            if path.is_symlink() or not path.is_file():
                raise ValueError("Artifacts must be regular files")
            relative = path.resolve().relative_to(self.settings.data.resolve())
            expected = ("runs", job["run_id"], "attempts", job["attempt_id"], "outputs")
            if relative.parts[:5] != expected:
                raise ValueError("Artifact does not belong to this attempt")
            records.append(
                (
                    uuid.uuid4().hex,
                    job["run_id"],
                    job["attempt_id"],
                    str(relative),
                    path.stat().st_size,
                    file_hash(path),
                    mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                )
            )
        with self.connect(write=True) as db:
            row = self.owned(db, job)
            if row["status"] == "cancelling":
                status, result, error = (
                    "cancelled",
                    None,
                    "Cancelled before artifact publication",
                )
            if status not in ("succeeded", "failed", "cancelled"):
                raise ValueError("Invalid terminal state")
            if status == "succeeded":
                result = SkillOutput.model_validate(result).model_dump(mode="json")
                if any(
                    result[key] != job[key]
                    for key in ("run_id", "attempt_id", "input_hash")
                ):
                    raise ValueError("Result belongs to different inputs or attempt")
            db.executemany("INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)", records)
            db.execute(
                "UPDATE attempts SET status=?,finished_at=?,error=? WHERE id=?",
                (status, now(), error, job["attempt_id"]),
            )
            db.execute(
                "UPDATE runs SET status=?,result=?,error=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=?",
                (
                    status,
                    canonical(result) if result is not None else None,
                    error,
                    now(),
                    job["run_id"],
                ),
            )
            self.event(
                db,
                job["run_id"],
                job["attempt_id"],
                status,
                error
                or "Engineering execution finished; physical testing and engineering approval remain open",
            )

    def artifact(self, run_id, artifact_id):
        with self.connect() as db:
            row = db.execute(
                "SELECT * FROM artifacts WHERE run_id=? AND id=?", (run_id, artifact_id)
            ).fetchone()
            if not row:
                raise KeyError(artifact_id)
        path = self.settings.data / row["path"]
        try:
            if (
                path.is_symlink()
                or not path.resolve().is_relative_to(self.settings.data.resolve())
                or path.stat().st_size != row["bytes"]
                or file_hash(path) != row["sha256"]
            ):
                raise Conflict(
                    "Artifact integrity check failed; output was changed after publication"
                )
        except OSError as error:
            raise Conflict("Published artifact is missing or unreadable") from error
        return path, dict(row)
