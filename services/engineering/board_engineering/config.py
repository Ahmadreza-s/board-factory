from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def now():
    return datetime.now(UTC).isoformat()


def canonical(value):
    return json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    )


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def file_hash(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    )


@dataclass(frozen=True)
class Settings:
    root: Path = ROOT
    data: Path = ROOT / "dist/engineering/service"
    lease_seconds: float = 15.0
    poll_seconds: float = 0.5

    @classmethod
    def from_env(cls):
        return cls(
            data=Path(
                os.environ.get("BOARD_FACTORY_ENGINEERING_DATA", cls.data)
            ).resolve()
        )

    @property
    def database(self):
        return self.data / "jobs.sqlite3"
