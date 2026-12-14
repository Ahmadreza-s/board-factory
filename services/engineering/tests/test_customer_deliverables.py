import hashlib
import io
import json
from zipfile import ZipFile

import pytest

from board_engineering import customer_deliverables as delivery
from conftest import output_file
from test_run_review import reviewed_prompt


NOMINAL = """Board Factory supported sensor RC: adc0-nominal
* Declared behavioral MCU input: 1 GOhm leakage and static 10 pF.
VINPUT source 0 DC 3 AC 1
RSOURCE source sensor 1e-06
RFILTER sensor adc 10000
CFILTER adc 0 1e-07
RLOAD adc 0 1G
CLOAD adc 0 1e-11
.control
op
.endc
.end
"""


def intake(client):
    reviewed = reviewed_prompt(client)
    return client.post("/reviews/runs", json=reviewed).raise_for_status().json()


@pytest.fixture
def successful(client, monkeypatch):
    run = intake(client)
    base = f"/runs/{run['id']}"
    store = client.app.state.store
    job = store.claim("delivery-worker")
    package_file = output_file(store, job, "review.zip", "")
    identity = {key: job[key] for key in ("run_id", "attempt_id", "input_hash")}
    with ZipFile(package_file, "w") as archive:
        files = set().union(*(role.required for role in delivery.ROLES.values()))
        files |= {
            "electronics/lib/BoardFactory.pretty/C_0805_2012Metric.kicad_mod",
            "electronics/lib/BoardFactory.kicad_sym",
            "electronics/lib/LICENSE-KiCad.md",
            "electronics/sensor-control.kicad_prl",
            "manufacturing/gerbers/sensor-control-F_Cu.gtl",
            "manufacturing/drill/sensor-control-PTH.drl",
            "routing/repair-1/candidate.kicad_pcb",
            "source-brief.json",
        }
        for name in sorted(files):
            payload = "Controlled API fixture"
            if name == "simulation/adc0-nominal.cir":
                payload = NOMINAL
            elif name == "simulation/verification.json":
                payload = json.dumps({"status": "passed", "cutoff_hz": [159.139]})
            archive.writestr(name, payload)
        archive.writestr("release-manifest.json", json.dumps(identity))
    store.finish(
        job,
        "succeeded",
        files=[package_file],
        result={
            **identity,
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
        },
    )
    artifact = store.get(run["id"])["artifacts"][0]

    def checked_release(
        path, *, expected_revision, expected_input_hash, expected_zip_sha256
    ):
        assert path == package_file
        assert expected_revision == run["design_revision"]
        assert expected_input_hash == run["input_hash"]
        assert expected_zip_sha256 == artifact["sha256"]
        return {
            "design_revision": expected_revision,
            "input_hash": expected_input_hash,
            "zip_sha256": expected_zip_sha256,
        }

    monkeypatch.setattr(delivery, "validate_review_zip", checked_release)
    approval = {
        "reviewer": "Delivery operator",
        "input_hash": run["input_hash"],
        "artifact_id": artifact["id"],
        "sha256": artifact["sha256"],
    }
    return base, approval, package_file


def test_unsupported_reference_and_queued_pilot_have_no_downloads(client, accepted):
    response = (
        client.get(f"/runs/{accepted['id']}/deliverables").raise_for_status().json()
    )
    assert {role["status"] for role in response["roles"]} == {"unavailable"}
    assert all(role["download_path"] is None for role in response["roles"])
    run = intake(client)
    response = client.get(f"/runs/{run['id']}/deliverables").raise_for_status().json()
    assert {role["status"] for role in response["roles"]} == {"pending_run"}
    assert client.get(f"/runs/{run['id']}/deliverables/design").status_code == 409


def test_approval_is_required_for_role_downloads_and_tamper_is_blocked(
    client, successful
):
    base, approval, path = successful
    locked = client.get(base + "/deliverables").raise_for_status().json()
    assert locked["package_sha256"] is None
    assert {role["status"] for role in locked["roles"]} == {"awaiting_approval"}
    assert all(role["download_path"] is None for role in locked["roles"])
    assert client.get(base + "/deliverables/design").status_code == 409
    client.post(base + "/export-review", json=approval).raise_for_status()
    path.write_bytes(path.read_bytes() + b"changed")
    assert client.get(base + "/deliverables").status_code == 409
    assert client.get(base + "/deliverables/design").status_code == 409


def test_exact_role_downloads_are_bound_and_allowlisted(client, successful):
    base, approval, _ = successful
    client.post(base + "/export-review", json=approval).raise_for_status()
    result = client.get(base + "/deliverables").raise_for_status().json()
    assert result["package_sha256"] == approval["sha256"]
    assert result["engineering_approved"] is False
    assert result["physical_testing"] == "pending"
    assert {role["id"]: role["status"] for role in result["roles"]} == {
        "design": "available",
        "simulate": "partial",
        "schematic": "partial",
        "boq-bom": "available",
        "test-debug": "available",
    }
    for role in result["roles"]:
        response = client.get(role["download_path"]).raise_for_status()
        etag = '"' + hashlib.sha256(response.content).hexdigest() + '"'
        assert response.headers["etag"] == etag
        assert response.headers["content-type"] == "application/zip"
        assert response.headers["cache-control"] == "no-store"
        assert role["filename"] in response.headers["content-disposition"]
        with ZipFile(io.BytesIO(response.content)) as archive:
            manifest = json.loads(archive.read("delivery-manifest.json"))
            assert manifest["approved_package_sha256"] == approval["sha256"]
            assert manifest["run_id"] == result["run_id"]
            assert manifest["engineering_approved"] is False
            assert {item["path"] for item in manifest["files"]} == set(
                archive.namelist()
            ) - {"delivery-manifest.json"}
            assert all(
                hashlib.sha256(archive.read(item["path"])).hexdigest() == item["sha256"]
                for item in manifest["files"]
            )
            assert not any(
                name.startswith("routing/")
                or name in {"source-brief.json"}
                or name.endswith((".kicad_prl", ".SchDoc", ".slx"))
                for name in archive.namelist()
            )
            if role["id"] == "design":
                assert (
                    "manufacturing/gerbers/sensor-control-F_Cu.gtl"
                    in archive.namelist()
                )
            elif role["id"] == "simulate":
                assert "matlab/build_stm32_analog_model.m" in archive.namelist()
                inputs = json.loads(archive.read("matlab/nominal-channels.json"))
                assert (
                    inputs["channels"][0]["source_deck"]
                    == "simulation/adc0-nominal.cir"
                )
                assert inputs["channels"][0]["time_constant_s"] == pytest.approx(
                    0.00100009
                )
            elif role["id"] == "schematic":
                assert "verification/schematic.net" in archive.namelist()
            elif role["id"] == "boq-bom":
                assert "mechanical/modeled-boq.csv" in archive.namelist()
    assert client.get(base + "/deliverables/another").status_code == 404


def test_malformed_nominal_decks_do_not_offer_a_matlab_builder():
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr(
            "simulation/adc0-nominal.cir", NOMINAL.replace("CLOAD adc 0", "R2 adc 0")
        )
        archive.writestr(
            "simulation/verification.json", '{"status":"passed","cutoff_hz":[159.139]}'
        )
    with ZipFile(buffer) as archive:
        assert delivery._matlab_inputs(archive) is None
