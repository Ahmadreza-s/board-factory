from board_engineering.intake import EXAMPLE_PROMPT
from conftest import output_file


def reviewed_prompt(client):
    prompt = {"prompt": EXAMPLE_PROMPT}
    response = client.post("/intake", json=prompt).raise_for_status().json()
    draft = {
        "skill_id": "stm32-sensor-control",
        "prompt_request": prompt,
        "design": response["design"],
    }
    plan = client.post("/reviews/plan", json=draft).raise_for_status().json()
    return {
        "run": draft,
        "input_hash": plan["input_hash"],
        "reviewer": "Test operator",
        "brief": True,
        "parts": True,
        "changes": True,
    }


def test_review_decline_or_stale_plan_does_not_create_run(client):
    request = reviewed_prompt(client)
    assert (
        client.post("/reviews/runs", json={**request, "parts": False}).status_code
        == 422
    )
    stale = {**request, "run": {**request["run"], "timeout_seconds": 901}}
    assert client.post("/reviews/runs", json=stale).status_code == 409
    assert client.get("/runs").json() == []


def test_export_requires_matching_hash_and_preserves_pending_physical_status(client):
    request = reviewed_prompt(client)
    headers = {"Idempotency-Key": "reviewed-generation"}
    response = client.post("/reviews/runs", json=request, headers=headers)
    assert response.status_code == 202
    run = response.json()
    run_id = run["id"]
    assert run["review"]["reviewer"] == request["reviewer"]
    assert (
        client.post("/reviews/runs", json=request, headers=headers).status_code == 200
    )
    assert client.post("/runs", json=request["run"], headers=headers).status_code == 409
    store = client.app.state.store
    job = store.claim("review-test-worker")
    package = output_file(store, job, "review.zip", "test artifact")
    fabrication = output_file(store, job, "manufacturing/bom.csv", "part,count\n")
    preview = output_file(store, job, "preview/pcb/test.svg", "<svg/>")
    result = {
        "run_id": run_id,
        "attempt_id": job["attempt_id"],
        "input_hash": job["input_hash"],
        "design_revision": run["design_revision"],
        "skill_version": "test",
        "toolchain_smoke_passed": True,
        "native_errors_resolved": True,
        "engineering_approved": False,
        "native_warnings": 0,
        "stages": {},
        "physical_testing": "pending",
        "open_items": [],
        "completed_at": "2026-12-14T00:00:00+00:00",
    }
    store.finish(job, "succeeded", result=result, files=[package, fabrication, preview])
    base = f"/runs/{run_id}"
    by_name = {
        item["path"].split("/outputs/")[1]: item
        for item in client.get(base).json()["artifacts"]
    }
    for path in ("review.zip", "manufacturing/bom.csv"):
        item = by_name[path]
        assert item["export_locked"]
        assert client.get(f"{base}/artifacts/{item['id']}").status_code == 409
    assert (
        client.get(
            f"{base}/artifacts/{by_name['preview/pcb/test.svg']['id']}"
        ).status_code
        == 200
    )
    item = by_name["review.zip"]
    authorization = {
        "reviewer": "Export operator",
        "input_hash": run["input_hash"],
        "artifact_id": item["id"],
        "sha256": item["sha256"],
    }
    assert (
        client.post(
            base + "/export-review", json={**authorization, "sha256": "0" * 64}
        ).status_code
        == 409
    )
    reviewed = (
        client.post(base + "/export-review", json=authorization)
        .raise_for_status()
        .json()
    )
    assert reviewed["review"]["export"]["sha256"] == item["sha256"]
    assert (
        not reviewed["engineering_approved"]
        and reviewed["result"]["physical_testing"] == "pending"
    )
    assert all(not item["export_locked"] for item in reviewed["artifacts"])
    assert client.get(f"{base}/artifacts/{item['id']}").status_code == 200
    package.write_text("changed after export review")
    assert client.get(f"{base}/artifacts/{item['id']}").status_code == 409
