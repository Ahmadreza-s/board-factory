import json
from pathlib import Path

import pytest
from board_engineering.intake import EXAMPLE_PROMPT
from fastapi.testclient import TestClient
from lab_app.api import create_app
from lab_app.models import Project, ProjectSummary
from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[3]
SOURCE_ID = "neo-x2-wifi-source"


def source_brief():
    return json.loads(
        (ROOT / "engineering/projects/neo-x2-wifi.import.json").read_text()
    )


def create(client, body):
    response = client.post("/projects", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_actual_source_document_classifies_detail_and_summary_without_native_support(
    client, app, settings
):
    body = source_brief()
    body["title"] = "Renamed reference project"
    project = create(client, body)
    assert project["kind"] == "source_study" and project["state"] == "draft"
    assert project["assessment"] is None and project["plan"] is None
    assessment = client.post(f"/projects/{project['id']}/assess").json()
    assert assessment["status"] == "unsupported" and assessment["design"] is None
    current = client.get(f"/projects/{project['id']}").json()
    summary = client.get("/projects").json()[0]
    assert current["kind"] == summary["kind"] == "source_study"
    assert current["state"] == summary["state"] == "unsupported"
    assert current["assessment"] == assessment
    assert current["runs"] == [] and current["latest_run_id"] is None
    assert current["request"] == project["request"] and current["version"] == 1
    assert app.state.lab.engine.list() == []
    with TestClient(create_app(settings)) as restarted:
        assert restarted.get(f"/projects/{project['id']}").json() == current
        assert restarted.get("/projects").json()[0] == summary


@pytest.mark.parametrize(
    "document_id", [None, "another-source", SOURCE_ID + "-copy", SOURCE_ID.upper()]
)
def test_source_title_or_similar_document_id_cannot_reclassify_board(
    client, document_id
):
    request = {"prompt": EXAMPLE_PROMPT}
    if document_id is not None:
        request["documents"] = [
            {
                "id": document_id,
                "title": "NEO X2 Wi-Fi source study",
                "text": "Source study reference.",
            }
        ]
    project = create(client, {"title": "NEO X2 Wi-Fi source study", "request": request})
    assert project["kind"] == "board"
    assert client.get("/projects").json()[0]["kind"] == "board"


def test_profile_follows_current_saved_source_documents_and_preserves_history(client):
    source = create(client, source_brief())
    board_request = {"prompt": EXAMPLE_PROMPT, "documents": []}
    changed = client.patch(
        f"/projects/{source['id']}",
        json={"version": 1, "title": source["title"], "request": board_request},
    ).json()
    assert changed["id"] == source["id"] and changed["kind"] == "board"
    assert changed["version"] == 2 and changed["state"] == "draft"
    history = client.get(f"/projects/{source['id']}/revisions").json()
    assert history[1]["request"] == source["request"]
    assert history[1]["request"]["documents"][0]["id"] == SOURCE_ID
    restored = client.patch(
        f"/projects/{source['id']}",
        json={"version": 2, "title": source["title"], "request": source["request"]},
    ).json()
    assert restored["id"] == source["id"] and restored["kind"] == "source_study"
    assert restored["runs"] == [] and restored["latest_run_id"] is None
    assert client.get("/projects").json()[0]["kind"] == "source_study"


def test_kind_defaults_preserve_old_contracts_and_clients_cannot_set_profile(client):
    body = {"title": "Existing board", "request": {"prompt": EXAMPLE_PROMPT}}
    project = create(client, body)
    old_project = {key: value for key, value in project.items() if key != "kind"}
    old_summary = {
        key: value
        for key, value in client.get("/projects").json()[0].items()
        if key != "kind"
    }
    assert Project.model_validate(old_project).kind == "board"
    assert ProjectSummary.model_validate(old_summary).kind == "board"
    with pytest.raises(ValidationError):
        ProjectSummary.model_validate({**old_summary, "kind": "unsupported"})
    schema = json.loads((ROOT / "engineering/contracts/lab.schema.json").read_text())
    for name in ("Project", "ProjectSummary"):
        definition = schema["$defs"][name]
        assert "kind" not in definition["required"]
        assert definition["properties"]["kind"]["default"] == "board"
        assert definition["properties"]["kind"]["enum"] == [
            "board",
            "source_study",
            "reference_design",
        ]
    assert (
        client.post("/projects", json={**body, "kind": "source_study"}).status_code
        == 422
    )


def test_independent_design_has_separate_identity_without_invented_run(client):
    body = source_brief()
    body["request"]["documents"].append(
        {
            "id": "neo-reference-design-basis",
            "title": "Independent design basis",
            "text": "Independent reference; source datasheet supplies targets only.",
        }
    )
    project = create(client, body)
    assert project["kind"] == "reference_design"
    assert project["assessment"] is None and project["runs"] == []
    assert project["state"] == "draft" and project["latest_run_id"] is None
    assert client.get("/projects").json()[0]["kind"] == "reference_design"
    body["request"]["documents"] = body["request"]["documents"][:1]
    changed = client.patch(
        f"/projects/{project['id']}", json={"version": 1, **body}
    ).json()
    assert changed["kind"] == "source_study" and changed["version"] == 2
    assert changed["runs"] == []
    prior = client.get(f"/projects/{project['id']}/revisions").json()[1]
    assert prior["request"] == project["request"]


@pytest.mark.parametrize(
    "document_id", ["neo-reference-design-basis-copy", "NEO-REFERENCE-DESIGN-BASIS"]
)
def test_independent_title_or_nearby_document_id_does_not_bind_design(
    client, document_id
):
    project = create(
        client,
        {
            "title": "Independent reference inverter",
            "request": {
                "prompt": EXAMPLE_PROMPT,
                "documents": [
                    {"id": document_id, "title": "Design basis", "text": "Draft"}
                ],
            },
        },
    )
    assert project["kind"] == "board" and project["runs"] == []
