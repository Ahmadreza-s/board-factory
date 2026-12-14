from board_engineering import api
from board_engineering.intake import EXAMPLE_PROMPT
from conftest import approved_payload, output_file


def test_agent_endpoint_is_advisory_for_all_three_roles(client, monkeypatch):
    source = {"prompt": EXAMPLE_PROMPT}
    plan = client.post("/agent-plans", json=source).raise_for_status().json()
    assert plan["assessment_status"] == "ready"
    assert [entry["role"] for entry in plan["agent_reports"]] == [
        "requirements",
        "hardware",
        "verification",
    ]
    assert plan["execution_authorized"] is plan["engineering_approved"] is False
    assert client.get("/runs").json() == []
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    assert client.post("/agent-plans?mode=openai", json=source).status_code == 503


def test_specialty_readiness_separates_detection_from_verified_execution(client):
    response = client.get("/specialty-simulators").raise_for_status().json()
    assert set(response["tools"]) == {"simulink", "simscape-electrical", "ads"}
    for engine in response["tools"].values():
        assert engine["native_verified"] is False
        assert engine["state"] in {"detected", "unavailable"}


def test_old_queue_is_held_without_approval(client, store, accepted):
    with store.connect(write=True) as db:
        db.execute("DELETE FROM run_reviews WHERE run_id=?", (accepted["id"],))
    assert store.claim("worker") is None
    record = client.get(f"/runs/{accepted['id']}").json()
    assert record["status"] == "failed"
    assert client.post(f"/runs/{accepted['id']}/resume").status_code == 409


def test_supplier_endpoint_uses_only_successful_reviewed_input(
    client, store, monkeypatch
):
    source = {"prompt": EXAMPLE_PROMPT}
    design = client.post("/intake", json=source).raise_for_status().json()["design"]
    reviewed = approved_payload(
        client,
        {
            "skill_id": "stm32-sensor-control",
            "design": design,
            "prompt_request": source,
        },
    )
    record = client.post("/reviews/runs", json=reviewed).raise_for_status().json()
    url = f"/runs/{record['id']}/supplier-bom?boards=3"
    assert client.post(url).status_code == 409
    job = store.claim("review test")
    package = output_file(store, job, "review.zip", "controlled output")
    result = {
        **{key: job[key] for key in ("run_id", "attempt_id", "input_hash")},
        "design_revision": record["design_revision"],
        "skill_version": "1.0.0",
        "toolchain_smoke_passed": True,
        "native_errors_resolved": True,
        "engineering_approved": False,
        "native_warnings": 0,
        "stages": {},
        "physical_testing": "pending",
        "open_items": [],
        "completed_at": "2026-12-14T00:00:00Z",
    }
    store.finish(job, "succeeded", result=result, files=[package])
    monkeypatch.delenv(api.API_KEY_ENV, raising=False)
    denied = client.post(url)
    assert denied.status_code == 503
    assert denied.json()["detail"] == "supplier_not_configured"

    def observe(parts, *, design_revision, api_key, board_quantity):
        assert parts == design["parts"] and design_revision == record["design_revision"]
        assert api_key == "test-key-not-sent" and board_quantity == 3
        return {"status": "complete"}

    monkeypatch.setenv(api.API_KEY_ENV, "test-key-not-sent")
    monkeypatch.setattr(api, "observe_bom", observe)
    response = client.post(url).raise_for_status()
    assert response.json() == {"status": "complete"}
    assert response.headers["cache-control"] == "no-store"
    assert len(client.get(f"/runs/{record['id']}/artifacts").json()) == 1
