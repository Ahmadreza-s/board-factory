import pytest
from board_engineering.config import digest
from board_engineering.intake import assess
from board_engineering.models import PromptRequest
from fastapi.testclient import TestClient
from lab_app.api import create_app
from test_projects import accepted

EXPECTED = {
    "sensor-control": (80.0, 55.0, 1, 3.0, 160.0, 10, 9600),
    "slow-analog": (85.0, 60.0, 1, 1.8, 160.0, 10, 9600),
    "dual-acquisition": (90.0, 65.0, 2, 3.0, 1600.0, 37, 115200),
    "i2c-expansion": (100.0, 75.0, 1, 3.0, 3400.0, 50, 115200),
}


def test_template_claims_are_derived_from_complete_supported_intake(client, app):
    response = client.get("/project-templates")
    assert response.status_code == 200
    templates = response.json()
    assert {item["id"] for item in templates} == set(EXPECTED)
    assert client.get("/project-templates").json() == templates
    for item in templates:
        spec = item["spec"]
        assert (
            tuple(
                spec[field]
                for field in (
                    "width_mm",
                    "height_mm",
                    "adc_channels",
                    "adc_max_v",
                    "cutoff_hz",
                    "sample_rate_hz",
                    "uart_baud",
                )
            )
            == EXPECTED[item["id"]]
        )
        assessment = assess(PromptRequest.model_validate(item["request"]))
        assert assessment.status == "ready" and assessment.design is not None
        assert assessment.spec.model_dump(mode="json") == spec
        assert assessment.design.revision == item["design_revision"]
        assert digest(item["request"]) == item["request_hash"]
        assert assessment.design.firmware.part_number == "STM32F030K6T6TR"
        assert assessment.design.firmware.sample_rate_hz == spec["sample_rate_hz"]
        assert len(assessment.design.geometry.copper_layers) == 2
        assert not any("Reviewed profile default" in d for d in assessment.decisions)
        assert item["status"] == "supported" and not item["engineering_approved"]
        assert item["physical_testing"] == "pending"
        constraints = " ".join(item["constraints"])
        assert "External sensors" in constraints and "logic" in constraints
        assert "No sensor device or application-specific sensor driver" in constraints
        assert "Absolute analog accuracy" in constraints
        assert item["use_cases"] and item["capabilities"]
        assert "precision" not in item["name"].lower()
    assert client.get("/projects").json() == []
    assert app.state.lab.engine.list() == []


def test_template_creation_persists_only_fresh_briefs_and_preserves_existing_history(
    client, app, settings
):
    original, plan, run = accepted(client)
    before = client.get(f"/projects/{original['id']}").json()
    descriptors = client.get("/project-templates").json()
    projects = []
    for item in descriptors:
        response = client.post(f"/project-templates/{item['id']}/projects", json={})
        assert response.status_code == 201, response.text
        value = response.json()
        assert value["title"] == item["name"]
        assert value["request"] == item["request"]
        assert value["version"] == 1 and value["state"] == "draft"
        assert value["assessment"] is None and value["plan"] is None
        assert value["runs"] == [] and value["latest_run_id"] is None
        projects.append(value)
    assert len({value["id"] for value in projects}) == 4
    assert client.get(f"/projects/{original['id']}").json() == before
    assert client.get(f"/runs/{run['id']}/plan").json() == plan
    assert len(app.state.lab.engine.list()) == 1
    with TestClient(create_app(settings)) as restarted:
        assert len(restarted.get("/projects").json()) == 5
        for value in projects:
            assert restarted.get(f"/projects/{value['id']}").json() == value
            history = restarted.get(f"/projects/{value['id']}/revisions").json()
            assert len(history) == 1 and history[0]["request"] == value["request"]


def test_template_create_retries_are_idempotent_but_distinct_projects_stay_distinct(
    client, app
):
    path = "/project-templates/sensor-control/projects"
    headers = {"Idempotency-Key": "template-controller"}
    body = {"title": "Workshop controller"}
    first = client.post(path, json=body, headers=headers)
    repeated = client.post(path, json=body, headers=headers)
    assert first.status_code == 201 and repeated.status_code == 200
    assert first.json()["id"] == repeated.json()["id"]
    assert first.json()["title"] == body["title"]
    assert client.post(path, json={}, headers=headers).status_code == 409
    assert (
        client.post(
            "/project-templates/dual-acquisition/projects", json=body, headers=headers
        ).status_code
        == 409
    )
    second = client.post(path, json=body)
    assert second.status_code == 201 and second.json()["id"] != first.json()["id"]
    assert len(client.get("/projects").json()) == 2
    assert app.state.lab.engine.list() == []


@pytest.mark.parametrize(
    "body",
    [
        {"title": " "},
        {"title": ""},
        {"title": True},
        {"request": {"prompt": "Add unsupported features"}},
        {"supply_v": 230},
        {"brief": True, "parts": True, "changes": True},
    ],
)
def test_template_endpoint_cannot_override_claims_or_accept_execution_consent(
    client, app, body
):
    response = client.post("/project-templates/sensor-control/projects", json=body)
    assert response.status_code == 422
    assert client.get("/projects").json() == []
    assert app.state.lab.engine.list() == []


@pytest.mark.parametrize(
    "answers",
    [
        {"supply_v": 12.0},
        {"adc_channels": 3},
        {"width_mm": 60.0},
        {"sample_rate_hz": 1000},
        {"cutoff_hz": 1000.0},
    ],
)
def test_operator_edits_to_template_still_pass_through_supported_intake(
    client, app, answers
):
    value = client.post("/project-templates/dual-acquisition/projects", json={}).json()
    revised = client.patch(
        f"/projects/{value['id']}",
        json={
            "version": 1,
            "title": value["title"],
            "request": {**value["request"], "answers": answers},
        },
    )
    assert revised.status_code == 200 and revised.json()["version"] == 2
    plan = client.post(f"/projects/{value['id']}/plan", json={}).json()
    assert plan["assessment"]["status"] != "ready"
    assert plan["input_hash"] is None and plan["actions"] == []
    assert app.state.lab.engine.list() == []


def test_unknown_or_no_longer_supported_templates_never_create_projects(
    client, app, monkeypatch
):
    from lab_app import templates

    assert (
        client.post("/project-templates/unknown/projects", json={}).status_code == 404
    )
    original = templates.assess

    def blocked(*args, **kwargs):
        return original(*args, **kwargs).model_copy(
            update={"status": "unsupported", "unsupported": ["Profile changed"]}
        )

    monkeypatch.setattr(templates, "assess", blocked)
    assert client.get("/project-templates").status_code == 503
    assert (
        client.post("/project-templates/sensor-control/projects", json={}).status_code
        == 503
    )
    assert client.get("/projects").json() == []
    assert app.state.lab.engine.list() == []
