"""Real HTTP/worker acceptance for two prompt-generated boards and negative native fixtures."""

import hashlib
import io
import json
import os
import socket
import subprocess
import sys
import uuid
import zipfile
from datetime import UTC, datetime

import httpx
from common import ROOT, require, run
from pilot_sexpr import Atom as A
from pilot_sexpr import dumps, loads
from smoke_service import stop, wait_for

sys.path.insert(0, str(ROOT / "services/engineering"))
from board_engineering.intake import EXAMPLE_PROMPT, assess
from board_engineering.models import PromptRequest
from board_engineering.pilot_evidence import native_findings
from board_engineering.pilot_runner import simulate

PERSIAN_PROMPT = "یک برد STM32F030K6 با تغذیه ۵ ولت، ۲ ورودی آنالوگ از ۰ تا ۳٫۰ ولت، فیلتر با فرکانس قطع ۱۶۰۰ هرتز، I2C با فرکانس ۱۰۰ کیلوهرتز، سریال ۱۱۵۲۰۰ baud و SWD. ابعاد ۹۰ x ۶۵ میلی‌متر. control=PB1"


def analog_stress_fixture(data):
    assessed = assess(PromptRequest(prompt=EXAMPLE_PROMPT.replace("160 Hz", "3386 Hz")))
    assert assessed.status == "ready", assessed
    output = data / "adc-stress"
    output.mkdir()
    result = simulate(output, assessed.design, assessed.spec)
    settling = result["adc_sample_hold"]
    assert settling["channels"][0]["above_half_lsb"], settling
    verification = output / "simulation" / "verification.json"
    return {
        "design_revision": assessed.design.revision,
        "requested_cutoff_hz": assessed.spec.cutoff_hz,
        "adc_sample_hold": settling,
        "report": verification.relative_to(data).as_posix(),
    }


def negative_native_fixture(data, successful):
    package = next(
        item for item in successful["artifacts"] if item["path"].endswith("/review.zip")
    )
    source = data / package["path"]
    result = {}
    for kind in ("open", "short"):
        folder = data / ("negative-native-" + kind)
        with zipfile.ZipFile(source) as archive:
            for name in archive.namelist():
                if name.startswith("electronics/"):
                    archive.extract(name, folder)
        board_file = folder / "electronics/sensor-control.kicad_pcb"
        board = loads(board_file.read_text())
        if kind == "open":
            board = [
                node
                for node in board
                if not (
                    isinstance(node, list) and node and node[0] in ("segment", "via")
                )
            ]
        else:
            # Deliberately bridge the 5 V and GND terminals of the power header.
            design = json.loads(
                (data / "runs" / successful["id"] / "inputs/design.json").read_text()
            )
            first = next(
                p for p in design["geometry"]["placements"] if p["reference"] == "J1"
            )
            x, y = 100 + first["x_mm"], 100 - first["y_mm"]
            board.append(
                [
                    A("segment"),
                    [A("start"), x, y],
                    [A("end"), x, y + 2.54],
                    [A("width"), 0.25],
                    [A("layer"), "F.Cu"],
                    [A("net"), "5V"],
                    [A("uuid"), str(uuid.uuid4())],
                ]
            )
        board_file.write_text(dumps(board) + "\n")
        report = folder / "drc.json"
        run(
            [
                require("kicad-cli"),
                "pcb",
                "drc",
                "--format",
                "json",
                "--severity-all",
                "--schematic-parity",
                "--output",
                report,
                board_file,
            ],
            log=folder / "native.log",
        )
        findings = native_findings(report)
        assert findings["errors"] > 0, (kind, findings)
        if kind == "open":
            assert findings["unconnected"] > 0
        result[kind] = {
            "errors": findings["errors"],
            "unconnected": findings["unconnected"],
            "types": sorted(
                {f["type"] for f in findings["findings"] if f["severity"] == "error"}
            ),
        }
    return result


def main():
    label = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:6]
    data = ROOT / "dist/engineering/phase-3-smoke" / label
    data.mkdir(parents=True)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(
        os.environ,
        PYTHONPATH=str(ROOT / "services/engineering"),
        BOARD_FACTORY_ENGINEERING_DATA=str(data),
        LANGSMITH_TRACING="false",
    )
    processes = []
    streams = []

    def launch(kind):
        stream = (data / (kind + ".log")).open("wb")
        streams.append(stream)
        args = (
            [
                "-m",
                "uvicorn",
                "board_engineering.api:create_app",
                "--factory",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ]
            if kind == "api"
            else ["-m", "board_engineering.worker"]
        )
        process = subprocess.Popen(
            [sys.executable, *args],
            cwd=ROOT,
            env=env,
            stdout=stream,
            stderr=subprocess.STDOUT,
        )
        processes.append(process)
        return process

    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=15)
    try:
        launch("api")

        def ready():
            try:
                return client.get("/health").status_code == 200
            except httpx.TransportError:
                return False

        wait_for(ready)
        cases = []
        for prompt, status in [
            (
                "STM32 sensor board with 5 V supply and nominal filter cutoff 160 Hz",
                "needs_clarification",
            ),
            (EXAMPLE_PROMPT + " Add USB", "unsupported"),
            (EXAMPLE_PROMPT + " uart_tx=PA13", "needs_clarification"),
        ]:
            response = (
                client.post("/intake", json={"prompt": prompt})
                .raise_for_status()
                .json()
            )
            assert response["status"] == status and response["design"] is None
            cases.append(
                {
                    "prompt": prompt,
                    "status": status,
                    "questions": response["questions"],
                    "unsupported": response["unsupported"],
                }
            )
        before = client.get("/runs").json()
        assert before == []
        accepted = []
        for index, prompt in enumerate((EXAMPLE_PROMPT, PERSIAN_PROMPT)):
            request = {"prompt": prompt}
            assessment = client.post("/intake", json=request).raise_for_status().json()
            assert assessment["status"] == "ready", assessment
            draft = {
                "skill_id": "stm32-sensor-control",
                "design": assessment["design"],
                "prompt_request": request,
            }
            assert client.post("/runs", json=draft).status_code == 409
            plan = client.post("/reviews/plan", json=draft).raise_for_status().json()
            reviewed = {
                "run": draft,
                "input_hash": plan["input_hash"],
                "reviewer": "Integration test",
                "brief": True,
                "parts": True,
                "changes": True,
            }
            response = client.post(
                "/reviews/runs",
                json=reviewed,
                headers={"Idempotency-Key": f"pilot-{index}"},
            )
            assert response.status_code == 202, response.text
            accepted.append(response.json())
        assert (
            accepted[0]["input_hash"] != accepted[1]["input_hash"]
            and accepted[0]["design_revision"] != accepted[1]["design_revision"]
        )
        launch("worker")
        last = {}
        role_exports = []
        role_members = {
            "design": "electronics/sensor-control.kicad_pro",
            "simulate": "matlab/build_stm32_analog_model.m",
            "schematic": "electronics/sensor-control.kicad_sch",
            "boq-bom": "manufacturing/bom.csv",
            "test-debug": "verification/native-summary.json",
        }
        for index, record in enumerate(accepted):

            def terminal(record=record, index=index):
                response = client.get("/runs/" + record["id"]).raise_for_status().json()
                marker = (response["status"], response["stage"])
                if last.get(record["id"]) != marker:
                    print(f"Pilot {index + 1}: {marker}", flush=True)
                    last[record["id"]] = marker
                return (
                    response
                    if response["status"] in ("succeeded", "failed", "cancelled")
                    else None
                )

            finished = wait_for(terminal, 900)
            assert finished["status"] == "succeeded", finished["error"]
            assert (
                not finished["engineering_approved"]
                and finished["result"]["physical_testing"] == "pending"
            )
            native = finished["result"]["stages"]["native_design"]
            assert (
                native["erc"]["errors"]
                == native["drc"]["errors"]
                == native["drc"]["parity_issues"]
                == native["drc"]["unconnected"]
                == 0
            )
            package = next(
                a for a in finished["artifacts"] if a["path"].endswith("/review.zip")
            )
            assert package["export_locked"] and finished["review"]["export"] is None
            assert (
                client.get(
                    f"/runs/{record['id']}/artifacts/{package['id']}"
                ).status_code
                == 409
            )
            delivery_url = f"/runs/{record['id']}/deliverables"
            locked = client.get(delivery_url).raise_for_status().json()["roles"]
            assert {role["id"] for role in locked} == set(role_members)
            assert all(
                role["status"] == "awaiting_approval" and role["download_path"] is None
                for role in locked
            )
            assert client.get(delivery_url + "/design").status_code == 409
            authorization = {
                "reviewer": "Integration test",
                "input_hash": finished["input_hash"],
                "artifact_id": package["id"],
                "sha256": package["sha256"],
            }
            finished = (
                client.post(f"/runs/{record['id']}/export-review", json=authorization)
                .raise_for_status()
                .json()
            )
            assert finished["review"]["export"]["sha256"] == package["sha256"]
            assert not finished["engineering_approved"]
            deliveries = client.get(delivery_url).raise_for_status().json()
            assert deliveries["package_sha256"] == package["sha256"]
            delivery_hashes = {}
            for role in deliveries["roles"]:
                exported = client.get(role["download_path"]).raise_for_status()
                fingerprint = hashlib.sha256(exported.content).hexdigest()
                assert exported.headers["etag"] == f'"{fingerprint}"'
                with zipfile.ZipFile(io.BytesIO(exported.content)) as role_zip:
                    assert role_zip.testzip() is None
                    assert role_members[role["id"]] in role_zip.namelist()
                    manifest = json.loads(role_zip.read("delivery-manifest.json"))
                    assert (
                        manifest["approved_package_sha256"] == package["sha256"]
                        and manifest["design_revision"] == finished["design_revision"]
                        and manifest["engineering_approved"] is False
                    )
                delivery_hashes[role["id"]] = fingerprint
            assert delivery_hashes.keys() == role_members.keys()
            role_exports.append(delivery_hashes)
            content = (
                client.get(f"/runs/{record['id']}/artifacts/{package['id']}")
                .raise_for_status()
                .content
            )
            assert hashlib.sha256(content).hexdigest() == package["sha256"]
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                assert archive.testzip() is None
                agent_plan = json.loads(archive.read("verification/agent-plan.json"))
                assert agent_plan["assessment_status"] == "ready"
                assert agent_plan["design_revision"] == finished["design_revision"]
                assert not agent_plan["execution_authorized"]
                manifest = json.loads(archive.read("release-manifest.json"))
                for item in manifest["files"]:
                    value = archive.read(item["path"])
                    assert (
                        len(value) == item["bytes"]
                        and hashlib.sha256(value).hexdigest() == item["sha256"]
                    )
                design = json.loads(archive.read("design.json"))
                assert (
                    "preview/pcb/sensor-control.svg" in archive.namelist()
                    and "preview/schematic/sensor-control.svg" in archive.namelist()
                )
                repair = json.loads(archive.read("repair-history.json"))
                assert (
                    design["geometry"]["copper_layers"] == ["F.Cu", "B.Cu"]
                    and repair["original_unconnected"] > 0
                    and not repair["rules_relaxed"]
                )
                assert not any(
                    name.endswith(("In1_Cu.gbr", "In2_Cu.gbr"))
                    for name in archive.namelist()
                )
                analog = json.loads(archive.read("simulation/verification.json"))
                settling = analog["adc_sample_hold"]
                assert settling["kind"] == "behavioral_model"
                assert len(settling["channels"]) == index + 1
                for channel in analog["tolerance_envelopes"]:
                    assert len(channel["cases"]) == 9
                    for case in channel["cases"]:
                        sample = case["sample_hold"]
                        assert sample["deck"] in archive.namelist()
                        assert sample["max_error_v"] > 0
                bus = {case["capacitance_pf"]: case for case in analog["i2c_bus_loads"]}
                assert list(bus) == [50, 100, 200, 400]
                assert bus[100]["below_rise_limit"]
                assert not bus[400]["within_declared_bus_capacitance"]
                assert not bus[400]["below_rise_limit"]
                firmware = json.loads(archive.read("firmware/verification.json"))
                assert firmware["host_tests"]["status"] == "passed"
                assert firmware["host_tests"]["groups"] == 4
                assert firmware["host_tests"]["fuzz_bytes"] == 100000
                registers = json.loads(
                    archive.read("firmware/register-simulation/results.json")
                )
                assert registers == firmware["register_simulation"]
                assert registers["status"] == "passed"
                assert registers["evidence_kind"] == "simulation"
                assert registers["physical_execution"] == firmware["physical_execution"]
                assert registers["modeled_telemetry_frames_first_second"] == (
                    registers["adc_channels"] * registers["sample_rate_hz"]
                )
                assert registers["modeled_output_lease_ms"] == 1000
                assert firmware["reproducibility"]["matched_images"] == 3
                assert firmware["memory"]["reserved_stack_bytes"] >= 1024
                assert (
                    firmware["memory"]["conservative_stack_bound_bytes"]
                    <= firmware["memory"]["reserved_stack_bytes"]
                )
                mechanics = json.loads(archive.read("mechanical/verification.json"))
                fit = mechanics["fit_tolerance_simulation"]
                assert fit["source_contract_hash"] == mechanics["contract_hash"]
                assert (
                    fit["physical_testing"] == "pending"
                    and not fit["engineering_approved"]
                )
                assert not fit["cases"]["nominal_cad"]["non_positive_margins"]
                assert fit["cases"]["illustrative_adverse_stack"]["results"]
                for kind in ("development_board", "custom_pcb"):
                    bench = json.loads(archive.read(f"bench/{kind}.record.json"))
                    assert bench["board_kind"] == kind and bench["status"] == "pending"
                    assert (
                        bench["firmware_sha256"]
                        == hashlib.sha256(
                            archive.read("firmware/application.bin")
                        ).hexdigest()
                    )
                    assert all(
                        t["observed"] is None and t["status"] == "pending"
                        for t in bench["measurements"]
                    )
                coverage = json.loads(archive.read("requirement-coverage.json"))
                assert len([r for r in coverage if r["status"] == "passed"]) == 11
                assert [
                    r["requirement_id"] for r in coverage if r["status"] == "pending"
                ] == ["REQ-PHYSICAL"]
            (data / f"stm32-pilot-{index + 1}-review.zip").write_bytes(content)
            accepted[index] = finished
        negative = negative_native_fixture(data, accepted[0])
        report = {
            "checked_at": datetime.now(UTC).isoformat(),
            "data_directory": str(data),
            "supported_runs": accepted,
            "customer_role_exports": role_exports,
            "blocked_cases": cases,
            "negative_native_checks": negative,
            "analog_stress_case": analog_stress_fixture(data),
            "two_independent_input_revisions": True,
            "zip_hashes_verified": True,
            "engineering_approved": False,
        }
        (data / "acceptance.json").write_text(
            json.dumps(report, indent=2, ensure_ascii=False) + "\n"
        )
        print(
            f"Phase 3 prompt/native/firmware acceptance passed. Evidence: {data / 'acceptance.json'}",
            flush=True,
        )
    finally:
        client.close()
        for process in reversed(processes):
            stop(process)
        for stream in streams:
            stream.close()


if __name__ == "__main__":
    main()
