from pathlib import Path

import pytest
from board_engineering.api import create_app
from board_engineering.config import Settings
from board_engineering.models import RunCreate
from board_engineering.registry import Registry
from board_engineering.store import Store
from fastapi.testclient import TestClient


@pytest.fixture
def settings(tmp_path):
    return Settings(data=tmp_path / "service", lease_seconds=4)


@pytest.fixture
def store(settings):
    return Store(settings)


@pytest.fixture
def registry():
    return Registry()


@pytest.fixture
def request_model(registry):
    return RunCreate(skill_id="stm32-reference-verify", design=registry.fixture())


@pytest.fixture
def accepted(store, registry, request_model):
    return store.create(
        request_model.model_dump(mode="json"),
        registry.bundle(request_model),
        reviewer="Test operator",
    )[0]


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as client:
        yield client


def approved_payload(client, payload):
    plan = client.post("/reviews/plan", json=payload).raise_for_status().json()
    return {
        "run": payload,
        "input_hash": plan["input_hash"],
        "reviewer": "Test operator",
        "brief": True,
        "parts": True,
        "changes": True,
    }


def output_file(store, job, name="logs/evidence.txt", text="recorded evidence"):
    path: Path = (
        store.settings.data
        / "runs"
        / job["run_id"]
        / "attempts"
        / job["attempt_id"]
        / "outputs"
        / name
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path
