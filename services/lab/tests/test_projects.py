import json

import pytest
from board_engineering.config import digest
from board_engineering.intake import EXAMPLE_PROMPT
from board_engineering.models import RunCreate
from board_engineering.registry import Registry
from fastapi.testclient import TestClient
from lab_app.api import create_app


def project(client, prompt=EXAMPLE_PROMPT, title="STM32 sensor controller"):
    response = client.post(
        "/projects", json={"title": title, "request": {"prompt": prompt}}
    )
    assert response.status_code == 201, response.text
    return response.json()


def planned(client, **kwargs):
    value = project(client, **kwargs)
    response = client.post(f"/projects/{value['id']}/plan", json={"mode": "local"})
    assert response.status_code == 200, response.text
    return value, response.json()


def approval(value, plan, **changes):
    return {
        "version": value["version"],
        "input_hash": plan["input_hash"],
        "reviewer": "Lab test operator",
        "brief": True,
        "parts": True,
        "changes": True,
        **changes,
    }


def accepted(client):
    value, plan = planned(client)
    response = client.post(
        f"/projects/{value['id']}/runs",
        json=approval(value, plan),
        headers={"Idempotency-Key": "build-one"},
    )
    assert response.status_code == 202, response.text
    return value, plan, response.json()


def test_projects_persist_and_brief_history_is_immutable(client, settings):
    value = project(client)
    changed = {
        **value["request"],
        "prompt": value["request"]["prompt"] + " control=PB1",
    }
    response = client.patch(
        f"/projects/{value['id']}",
        json={"version": 1, "title": "Revised controller", "request": changed},
    )
    assert response.status_code == 200
    assert response.json()["version"] == 2
    with TestClient(create_app(settings)) as restarted:
        current = restarted.get(f"/projects/{value['id']}").json()
        history = restarted.get(f"/projects/{value['id']}/revisions").json()
    assert current["title"] == "Revised controller" and current["request"] == changed
    assert [r["version"] for r in history] == [2, 1]
    assert history[1]["request"] == value["request"]
    assert current["assessment"] is None and current["plan"] is None
    assert history[1]["request_hash"] == digest(value["request"])


def test_unchanged_save_does_not_invalidate_review_but_stale_save_conflicts(client):
    value, plan = planned(client)
    same = client.patch(
        f"/projects/{value['id']}",
        json={"version": 1, "title": value["title"], "request": value["request"]},
    )
    assert same.json()["version"] == 1 and same.json()["plan"]["id"] == plan["id"]
    changed = client.patch(
        f"/projects/{value['id']}",
        json={"version": 1, "title": "Changed title", "request": value["request"]},
    )
    assert changed.status_code == 200 and changed.json()["version"] == 2
    stale = client.patch(
        f"/projects/{value['id']}",
        json={"version": 1, "title": "Lost update", "request": value["request"]},
    )
    assert stale.status_code == 409
    assert client.get(f"/projects/{value['id']}").json()["title"] == "Changed title"
    assert (
        client.post(
            f"/projects/{value['id']}/runs", json=approval(value, plan)
        ).status_code
        == 409
    )


@pytest.mark.parametrize(
    "prompt,status",
    [
        ("Design an STM32 board", "needs_clarification"),
        (EXAMPLE_PROMPT + " Add USB", "unsupported"),
    ],
)
def test_blocked_advisory_plans_never_queue_native_jobs(client, app, prompt, status):
    value = project(client, prompt=prompt)
    assessment = client.post(f"/projects/{value['id']}/assess").json()
    plan = client.post(f"/projects/{value['id']}/plan", json={}).json()
    assert assessment["status"] == status == plan["assessment"]["status"]
    assert plan["input_hash"] is None and plan["actions"] == []
    assert not plan["agent_plan"]["execution_authorized"]
    assert (
        client.post(
            f"/projects/{value['id']}/runs",
            json={**approval(value, plan), "input_hash": "a" * 64},
        ).status_code
        == 409
    )
    assert app.state.lab.engine.list() == []


def test_creation_is_idempotent_and_different_input_cannot_reuse_a_key(client):
    body = {"title": "Controller", "request": {"prompt": EXAMPLE_PROMPT}}
    headers = {"Idempotency-Key": "new-project"}
    first = client.post("/projects", json=body, headers=headers)
    repeated = client.post("/projects", json=body, headers=headers)
    assert first.status_code == 201 and repeated.status_code == 200
    assert first.json()["id"] == repeated.json()["id"]
    assert (
        client.post(
            "/projects", json={**body, "title": "Different"}, headers=headers
        ).status_code
        == 409
    )
    assert len(client.get("/projects").json()) == 1


def test_run_acceptance_is_idempotent_and_frozen_to_project_plan(client, app):
    value, plan, run = accepted(client)
    assert run["project_id"] == value["id"] and run["project_version"] == 1
    assert run["review"]["reviewer"] == "Lab test operator"
    assert not run["engineering_approved"]
    repeated = client.post(
        f"/projects/{value['id']}/runs",
        json=approval(value, plan),
        headers={"Idempotency-Key": "build-one"},
    )
    assert repeated.status_code == 200 and repeated.json()["id"] == run["id"]
    bundle = json.loads(
        (
            app.state.lab.settings.engine.data
            / "runs"
            / run["id"]
            / "inputs/bundle.json"
        ).read_text()
    )
    assert bundle["application"]["project_id"] == value["id"]
    assert bundle["application"]["project_version"] == 1
    assert bundle["application"]["agent_plan"] == plan["agent_plan"]
    assert digest(bundle) == run["input_hash"]
    assert (
        client.post(
            f"/projects/{value['id']}/runs",
            json=approval(value, plan, reviewer="Another operator"),
            headers={"Idempotency-Key": "build-one"},
        ).status_code
        == 409
    )


@pytest.mark.parametrize(
    "field,value",
    [
        ("brief", False),
        ("parts", False),
        ("changes", False),
        ("brief", 1),
        ("parts", 1.0),
        ("changes", "true"),
        ("reviewer", " "),
    ],
)
def test_generation_needs_all_explicit_consents(client, field, value):
    project_value, plan = planned(client)
    response = client.post(
        f"/projects/{project_value['id']}/runs",
        json=approval(project_value, plan, **{field: value}),
    )
    assert response.status_code == 422


def test_unplanned_wrong_hash_and_changed_sources_cannot_create_runs(
    client, app, monkeypatch
):
    value = project(client)
    dummy = {"input_hash": "a" * 64}
    assert (
        client.post(
            f"/projects/{value['id']}/runs", json=approval(value, dummy)
        ).status_code
        == 409
    )
    plan = client.post(f"/projects/{value['id']}/plan", json={}).json()
    assert (
        client.post(
            f"/projects/{value['id']}/runs",
            json=approval(value, plan, input_hash="b" * 64),
        ).status_code
        == 409
    )
    from lab_app import application

    original = application.engine_bundle

    def changed(*args):
        request, bundle = original(*args)
        bundle["changed_after_review"] = True
        return request, bundle

    monkeypatch.setattr(application, "engine_bundle", changed)
    assert (
        client.post(
            f"/projects/{value['id']}/runs", json=approval(value, plan)
        ).status_code
        == 409
    )
    assert app.state.lab.engine.list() == []


def test_project_link_and_queue_creation_roll_back_together(client, app, monkeypatch):
    value, plan = planned(client)
    engine = app.state.lab.engine
    original = engine.event

    def race(db, run_id, attempt, kind, message):
        original(db, run_id, attempt, kind, message)
        if kind == "accepted":
            db.execute(
                "UPDATE lab_projects SET version=version+1 WHERE id=?", (value["id"],)
            )

    monkeypatch.setattr(engine, "event", race)
    response = client.post(f"/projects/{value['id']}/runs", json=approval(value, plan))
    assert response.status_code == 409
    assert (
        engine.list() == []
        and client.get(f"/projects/{value['id']}").json()["version"] == 1
    )
    assert not list((engine.settings.data / "runs").glob("*/inputs/bundle.json"))


def test_resume_and_source_inspection_keep_original_version_after_project_revision(
    client,
):
    value, plan, run = accepted(client)
    assert client.post(f"/runs/{run['id']}/cancel").json()["status"] == "cancelled"
    client.patch(
        f"/projects/{value['id']}",
        json={
            "version": 1,
            "title": "New brief",
            "request": {"prompt": EXAMPLE_PROMPT + " control=PB1"},
        },
    ).raise_for_status()
    resumed = client.post(f"/runs/{run['id']}/resume").json()
    assert resumed["status"] == "queued" and resumed["project_version"] == 1
    assert client.get(f"/runs/{run['id']}/brief").json()["request"] == value["request"]
    assert client.get(f"/runs/{run['id']}/plan").json() == plan
    assert client.get(f"/projects/{value['id']}").json()["state"] == "draft"


def test_foreign_engine_history_and_legacy_routes_are_not_application_data(client, app):
    registry = Registry()
    request = RunCreate(skill_id="stm32-reference-verify", design=registry.fixture())
    record, _ = app.state.lab.engine.create(
        request.model_dump(mode="json"),
        registry.bundle(request),
        reviewer="Fixture operator",
    )
    assert client.get("/projects").json() == []
    for suffix in (
        "",
        "/events",
        "/deliverables",
        "/brief",
        "/plan",
        "/previews",
        "/previews/schematic/regions",
    ):
        assert client.get(f"/runs/{record['id']}" + suffix).status_code == 404
    for path in ("/runs", "/intake", "/fixtures/stm32f030k6-reference", "/catalog"):
        assert client.get(path).status_code == 404


def test_deadline_is_part_of_the_exact_approved_plan(client):
    value = project(client)
    plan = client.post(
        f"/projects/{value['id']}/plan", json={"timeout_seconds": 1}
    ).json()
    assert plan["timeout_seconds"] == 1
    assert (
        client.post(
            f"/projects/{value['id']}/runs", json=approval(value, plan)
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"/projects/{value['id']}/runs",
            json=approval(value, plan, timeout_seconds=1),
        ).status_code
        == 202
    )
