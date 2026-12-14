import hashlib
import json
import os
import struct
import time

import pytest
from fastapi.testclient import TestClient
from lab_app.api import create_app
from lab_app.settings import LabSettings
from test_projects import accepted, project


def test_optional_bearer_auth_is_server_side_and_never_serialized(tmp_path):
    token = "lab-private-test-secret"
    settings = LabSettings(data=tmp_path / "private", token=token)
    with TestClient(create_app(settings)) as client:
        assert client.get("/health").status_code == 401
        assert (
            client.get("/health", headers={"Authorization": "Bearer wrong"}).status_code
            == 401
        )
        response = client.get(
            "/capabilities", headers={"Authorization": "Bearer " + token}
        )
        assert response.status_code == 200
        assert response.json()["authentication_configured"] is True
        assert token not in response.text


def test_hosted_configuration_requires_auth_and_explicit_origins(monkeypatch, tmp_path):
    monkeypatch.setenv("BOARD_FACTORY_LAB_DATA", str(tmp_path))
    monkeypatch.setenv("BOARD_FACTORY_LAB_ALLOWED_HOSTS", "lab.example.com")
    monkeypatch.delenv("BOARD_FACTORY_LAB_TOKEN", raising=False)
    with pytest.raises(ValueError, match="require"):
        LabSettings.from_env()
    monkeypatch.setenv("BOARD_FACTORY_LAB_TOKEN", "test-secret")
    assert LabSettings.from_env().allowed_hosts == ("lab.example.com",)


def test_origin_host_and_body_boundaries_reject_untrusted_requests(client):
    assert (
        client.get(
            "/health", headers={"Origin": "https://untrusted.example"}
        ).status_code
        == 403
    )
    assert (
        client.get("/health", headers={"Host": "untrusted.example"}).status_code == 400
    )
    assert (
        client.post(
            "/projects",
            content=b"x" * (2 * 1024 * 1024 + 1),
            headers={"Content-Type": "application/json"},
        ).status_code
        == 413
    )
    assert (
        client.post(
            "/projects", json={"title": " ", "request": {"prompt": "STM32"}}
        ).status_code
        == 422
    )


def test_capability_worker_state_uses_real_recent_process_heartbeat(client, settings):
    first = client.get("/capabilities").json()
    assert first["execution"]["worker_connected"] is False
    assert first["planning"]["local"] is True
    assert first["delivery"]["physical_testing"] == "pending"
    directory = settings.data / "workers"
    directory.mkdir()
    path = directory / "test.json"
    path.write_text(
        json.dumps(
            {
                "app": "ONYXUN Electronics Lab",
                "pid": os.getpid(),
                "heartbeat_epoch": time.time(),
            }
        )
    )
    assert client.get("/capabilities").json()["execution"]["worker_connected"] is True
    path.write_text(
        json.dumps(
            {
                "app": "ONYXUN Electronics Lab",
                "pid": os.getpid(),
                "heartbeat_epoch": time.time() - 11,
            }
        )
    )
    assert client.get("/capabilities").json()["execution"]["worker_connected"] is False


def test_integration_metadata_distinguishes_cli_discovery_from_native_qualification(
    client, app, monkeypatch
):
    import subprocess

    def forbidden(*_args, **_kwargs):
        raise AssertionError("Capability discovery must not launch optional tools")

    monkeypatch.setattr(subprocess, "run", forbidden)
    result = client.get("/capabilities")
    assert result.status_code == 200
    integrations = {item["id"]: item for item in result.json()["integrations"]}
    assert set(integrations) == {
        "knowledge",
        "semantic-retrieval",
        "ads",
        "ltspice",
        "chilaboard",
    }
    assert integrations["knowledge"]["state"] == "available"
    assert integrations["semantic-retrieval"]["state"] == "unconfigured"
    assert "--model-dir" in integrations["semantic-retrieval"]["setup"]
    assert integrations["ads"]["state"] == "requires_license"
    assert "BOARD_FACTORY_ADS_PYTHON" in integrations["ads"]["setup"]
    assert integrations["ltspice"]["state"] == "native_trace_pending"
    assert "does not install or launch" in integrations["ltspice"]["scope"]
    assert all(not item["native_verified"] for item in integrations.values())
    assert all(item["scope"] and item["setup"] for item in integrations.values())
    assert result.json()["delivery"]["matlab"] == "requires_license"
    assert result.json()["delivery"]["altium"] == "requires_windows_license"
    assert app.state.lab.engine.list() == []


@pytest.mark.parametrize(
    "configuration,state",
    [
        ("none", "unconfigured"),
        ("missing", "unavailable"),
        ("present", "configured_unverified"),
        ("oversized", "unavailable"),
    ],
)
def test_catalog_capability_checks_only_server_configuration_and_size(
    client, monkeypatch, tmp_path, configuration, state
):
    from pathlib import Path

    path = tmp_path / "catalog.csv"
    monkeypatch.delenv("BOARD_FACTORY_CHILABOARD_CSV", raising=False)
    if configuration != "none":
        monkeypatch.setenv("BOARD_FACTORY_CHILABOARD_CSV", str(path))
    if configuration == "present":
        path.write_bytes(b"Unverified catalog bytes, not loaded during discovery")
    if configuration == "oversized":
        with path.open("wb") as stream:
            stream.truncate(20 * 1024 * 1024 + 1)

    def forbidden(_self):
        raise AssertionError("Capability discovery must not read the catalog payload")

    monkeypatch.setattr(Path, "read_bytes", forbidden)
    result = client.get("/capabilities")
    assert result.status_code == 200
    item = next(
        item for item in result.json()["integrations"] if item["id"] == "chilaboard"
    )
    assert item["state"] == state and item["native_verified"] is False
    assert str(path) not in result.text


def test_missing_openai_provider_is_explicit_and_cannot_become_local_success(
    client, monkeypatch
):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("BOARD_FACTORY_ENGINEERING_OPENAI_MODEL", raising=False)
    value = project(client)
    response = client.post(f"/projects/{value['id']}/plan", json={"mode": "openai"})
    assert response.status_code == 503
    assert client.get(f"/projects/{value['id']}").json()["plan"] is None


def test_skills_expose_only_the_reviewed_product_manifest(client, settings):
    from board_engineering.registry import Registry

    response = client.get("/skills")
    assert response.status_code == 200
    expected = Registry(settings.root).skill("stm32-sensor-control")
    assert response.json() == [expected.model_dump(mode="json")]
    assert response.json()[0]["postconditions"]
    assert response.json()[0]["allowed_tools"]
    assert "stm32-reference-verify" not in response.text


def test_unverified_skill_metadata_fails_closed(client, monkeypatch):
    from board_engineering.registry import Registry

    def unverified(_self, _skill_id):
        raise ValueError("Skill capabilities differ from the reviewed handler")

    monkeypatch.setattr(Registry, "skill", unverified)
    response = client.get("/skills")
    assert response.status_code == 503
    assert "could not be verified" in response.json()["detail"]


def published_preview(client, app, assembly=True, pcb_back=True):
    value, _plan, run = accepted(client)
    engine = app.state.lab.engine
    job = engine.claim("lab-preview-test")
    base = (
        engine.settings.data
        / "runs"
        / job["run_id"]
        / "attempts"
        / job["attempt_id"]
        / "outputs"
    )
    files = []
    assets = [
        (
            "preview/pcb/sensor-control.svg",
            b'<svg xmlns="http://www.w3.org/2000/svg"/>',
        ),
        ("mechanical/tray.stl", b"solid tray\nendsolid tray\n"),
        ("mechanical/private-native.step", b"private"),
    ]
    if pcb_back:
        assets.append(
            (
                "preview/pcb/sensor-control-back.svg",
                b'<svg xmlns="http://www.w3.org/2000/svg"><title>Back copper fixture</title></svg>',
            )
        )
    if assembly:
        # A minimal self-contained GLB fixture checks delivery integrity only;
        # actual assembly geometry is verified by the native acceptance suite.
        scene = json.dumps({"asset": {"version": "2.0"}, "scenes": [{}], "scene": 0})
        payload = scene.encode() + b" " * (-len(scene.encode()) % 4)
        assets.append(
            (
                "mechanical/board-assembly.glb",
                struct.pack("<4sII", b"glTF", 2, 20 + len(payload))
                + struct.pack("<I4s", len(payload), b"JSON")
                + payload,
            )
        )
    for relative, data in assets:
        path = base / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        files.append(path)
    engine.finish(
        job,
        "failed",
        error="Synthetic partial output; no native result is asserted",
        files=files,
    )
    return value, run["id"], files


def test_known_native_inspection_is_bounded_hash_checked_and_does_not_unlock_export(
    client, app
):
    _project, run_id, files = published_preview(client, app)
    previews = client.get(f"/runs/{run_id}/previews").json()
    assert previews["run_id"] == run_id
    mechanical = next(p for p in previews["previews"] if p["kind"] == "mechanical")
    assert mechanical["available"] and mechanical["inspection_only"]
    response = client.get(mechanical["download_path"])
    assert response.status_code == 200 and response.content == files[1].read_bytes()
    assert (
        response.headers["etag"]
        == '"' + hashlib.sha256(response.content).hexdigest() + '"'
    )
    assert response.headers["x-lab-preview"] == "inspection-only"
    run = client.get(f"/runs/{run_id}").json()
    artifact = next(
        a for a in run["artifacts"] if a["path"].endswith("/mechanical/tray.stl")
    )
    assert artifact["export_locked"]
    assert client.get(f"/runs/{run_id}/artifacts/{artifact['id']}").status_code == 409
    assert client.get(f"/runs/{run_id}/previews/private-native.step").status_code == 404
    files[1].write_bytes(b"changed after publication")
    assert client.get(mechanical["download_path"]).status_code == 409


def test_preview_limit_is_independent_of_package_release(client, app, monkeypatch):
    _project, run_id, _files = published_preview(client, app)
    from lab_app import previews

    monkeypatch.setattr(previews, "MAX_PREVIEW_BYTES", 4)
    result = client.get(f"/runs/{run_id}/previews").json()
    assert all(not p["available"] for p in result["previews"])
    assert client.get(f"/runs/{run_id}/previews/mechanical").status_code == 409


def test_assembly_inspection_is_project_bound_and_does_not_release_native_glb(
    client, app
):
    project, run_id, files = published_preview(client, app)
    manifest = client.get(f"/runs/{run_id}/previews").json()
    assert len(manifest["previews"]) == 5
    assert manifest["project_id"] == project["id"]
    assert manifest["project_version"] == project["version"]
    item = next(p for p in manifest["previews"] if p["kind"] == "assembly")
    assert item["available"] and item["inspection_only"]
    assert item["media_type"] == "model/gltf-binary"
    assert item["download_path"] == f"/runs/{run_id}/previews/assembly"
    response = client.get(item["download_path"])
    assert response.status_code == 200
    assert response.headers["content-type"] == "model/gltf-binary"
    assert response.headers["etag"] == '"' + item["sha256"] + '"'
    assert response.headers["x-lab-preview"] == "inspection-only"
    assert response.content == files[-1].read_bytes()
    assert len(response.content) == item["bytes"]
    assert hashlib.sha256(response.content).hexdigest() == item["sha256"]
    record = client.get(f"/runs/{run_id}").json()
    assert record["design_revision"] == manifest["design_revision"]
    artifact = next(
        a for a in record["artifacts"] if a["path"].endswith("/board-assembly.glb")
    )
    assert artifact["export_locked"]
    assert client.get(f"/runs/{run_id}/artifacts/{artifact['id']}").status_code == 409
    files[-1].write_bytes(response.content[:-1] + b"X")
    assert client.get(item["download_path"]).status_code == 409


def test_historical_run_without_assembly_keeps_honest_unavailable_metadata(client, app):
    _project, run_id, _files = published_preview(client, app, assembly=False)
    result = client.get(f"/runs/{run_id}/previews").json()
    item = next(p for p in result["previews"] if p["kind"] == "assembly")
    assert not item["available"] and item["inspection_only"]
    assert all(
        item[field] is None
        for field in ("download_path", "sha256", "bytes", "media_type")
    )
    assert client.get(f"/runs/{run_id}/previews/assembly").status_code == 404


def test_assembly_size_bound_cannot_be_bypassed_by_native_artifact_route(
    client, app, monkeypatch
):
    _project, run_id, _files = published_preview(client, app)
    from lab_app import previews

    monkeypatch.setattr(previews, "MAX_PREVIEW_BYTES", 4)
    result = client.get(f"/runs/{run_id}/previews").json()
    item = next(p for p in result["previews"] if p["kind"] == "assembly")
    assert not item["available"] and item["download_path"] is None
    assert client.get(f"/runs/{run_id}/previews/assembly").status_code == 409


def test_back_copper_inspection_is_distinct_bounded_and_hash_checked(client, app):
    project, run_id, files = published_preview(client, app)
    manifest = client.get(f"/runs/{run_id}/previews").json()
    assert len(manifest["previews"]) == 5
    assert manifest["project_id"] == project["id"]
    assert manifest["project_version"] == project["version"]
    item = next(p for p in manifest["previews"] if p["kind"] == "pcb_back")
    assert item["available"] and item["inspection_only"]
    assert item["media_type"] == "image/svg+xml"
    assert item["download_path"] == f"/runs/{run_id}/previews/pcb_back"
    response = client.get(item["download_path"])
    source = next(p for p in files if p.name == "sensor-control-back.svg")
    assert response.status_code == 200 and response.content == source.read_bytes()
    assert response.headers["content-type"] == "image/svg+xml"
    assert response.headers["etag"] == '"' + item["sha256"] + '"'
    assert response.headers["x-lab-preview"] == "inspection-only"
    assert len(response.content) == item["bytes"]
    assert hashlib.sha256(response.content).hexdigest() == item["sha256"]
    assert response.content != client.get(f"/runs/{run_id}/previews/pcb").content
    source.write_bytes(response.content[:-1] + b"X")
    assert client.get(item["download_path"]).status_code == 409


def test_historical_run_without_back_copper_stays_explicitly_unavailable(client, app):
    _project, run_id, _files = published_preview(client, app, pcb_back=False)
    result = client.get(f"/runs/{run_id}/previews").json()
    item = next(p for p in result["previews"] if p["kind"] == "pcb_back")
    assert not item["available"] and item["inspection_only"]
    assert all(
        item[field] is None
        for field in ("download_path", "sha256", "bytes", "media_type")
    )
    assert client.get(f"/runs/{run_id}/previews/pcb_back").status_code == 404


def test_back_copper_inspection_enforces_the_same_size_bound(client, app, monkeypatch):
    _project, run_id, _files = published_preview(client, app)
    from lab_app import previews

    monkeypatch.setattr(previews, "MAX_PREVIEW_BYTES", 4)
    result = client.get(f"/runs/{run_id}/previews").json()
    item = next(p for p in result["previews"] if p["kind"] == "pcb_back")
    assert not item["available"] and item["download_path"] is None
    assert client.get(f"/runs/{run_id}/previews/pcb_back").status_code == 409


def test_external_candidates_are_read_only_source_bound_and_never_promote_parts(
    client, monkeypatch, tmp_path
):
    assert client.get("/library/candidates", params={"q": "STM32"}).status_code == 503
    path = tmp_path / "reviewed.csv"
    data = (
        b"TYPE,NAME,DESCRIPTION,PATH,.PACKAGE,.MANF_P#,.MANF,HEIGHT\n"
        b"SCHLIB,STM32F030K6T6,Controller,MCU/test.SchLib,LQFP32,STM32F030K6T6,ST,1.2\n"
    )
    path.write_bytes(data)
    monkeypatch.setenv("BOARD_FACTORY_CHILABOARD_CSV", str(path))
    monkeypatch.setenv(
        "BOARD_FACTORY_CHILABOARD_SHA256", hashlib.sha256(data).hexdigest()
    )
    result = client.get("/library/candidates", params={"q": "STM32F030K6T6"})
    assert result.status_code == 200
    assert result.json()["status"] == "candidates_only"
    assert result.json()["source"]["sha256"] == hashlib.sha256(data).hexdigest()
    assert result.json()["results"][0]["match"] == "exact"
    assert result.json()["controlled_library_changed"] is False
    path.write_bytes(data + b"changed")
    assert client.get("/library/candidates", params={"q": "STM32"}).status_code == 503
