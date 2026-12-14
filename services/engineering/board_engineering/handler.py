"""Reviewed fixed-fixture stage dispatcher. Never accepts tool commands from HTTP."""

import os
import shutil
import sys
from pathlib import Path

from .config import ROOT, write_json
from .migrate import reference_design
from .registry import PILOT_TOOLS, TOOLS, verify_snapshot


def execute(stage, inputs, out, fingerprint):
    bundle = verify_snapshot(inputs, fingerprint)
    sys.path.insert(0, str(inputs / "scripts/engineering"))
    import common

    common.TOOLS = Path(os.environ["BOARD_FACTORY_ENGINEERING_TOOLS"])
    # All phase-0 modules import from this frozen project root.
    common.ROOT = inputs
    common.REFERENCE = inputs / "engineering/reference-stm32"
    import run_phase0 as fixture
    from doctor import inspect_tools

    fixture.TOOLS = common.TOOLS
    base_run = common.run
    allowed_tools = (
        PILOT_TOOLS if bundle["skill"]["handler"] == "stm32-pilot-v1" else TOOLS
    )

    def approved_run(command, **kwargs):
        actual = shutil.which(str(command[0])) or str(command[0])
        permitted = {
            str(common.discover(name))
            for name in allowed_tools
            if common.discover(name)
        }
        if str(Path(actual).resolve()) not in permitted:
            raise ValueError(f"Tool is outside the reviewed registry: {command[0]}")
        return base_run(command, **kwargs)

    fixture.run = approved_run
    # doctor imports its own alias; check its set is a subset of the reviewed tools.
    import doctor

    doctor.run = approved_run
    if bundle["skill"]["handler"] == "stm32-pilot-v1":
        common.run = approved_run
        from .pilot_runner import execute as execute_pilot

        result = execute_pilot(stage, inputs, out, bundle, common.TOOLS)
        if stage == "validate":
            from .agent_planning import plan_engineering
            from .models import PromptRequest

            request = PromptRequest.model_validate(bundle["request"]["prompt_request"])
            plan = plan_engineering(request, inputs)
            if (
                plan.assessment_status != "ready"
                or plan.design_revision != bundle["request"]["design"]["revision"]
            ):
                raise ValueError("Planning evidence disagrees with the approved draft")
            write_json(
                out / "verification" / "agent-plan.json", plan.model_dump(mode="json")
            )
        write_json(out / f"stage-{stage}.json", result)
        return
    contract = common.read_json(common.REFERENCE / "reference.json")
    out.mkdir(parents=True, exist_ok=True)
    if stage == "validate":
        fixture.validate_fixed_contract(contract)
        if (
            reference_design(inputs).model_dump(mode="json")
            != bundle["request"]["design"]
        ):
            raise ValueError("Shared model does not match the frozen native fixture")
        write_json(out / "design.json", bundle["request"]["design"])
        write_json(out / "reference.json", contract)
        shutil.copyfile(common.REFERENCE / "upstream.json", out / "upstream.json")
        shutil.copyfile(
            common.REFERENCE / "LOCAL-CHANGES.md", out / "reference-changes.md"
        )
        write_json(
            out / "toolchain.lock.json",
            common.read_json(inputs / "engineering/toolchain.lock.json"),
        )
        result = {
            "status": "passed",
            "scope": "Exact fixture, shared model and all dependency hashes agree",
        }
    elif stage == "preflight":
        result = inspect_tools()
        write_json(out / "toolchain.json", result)
        missing = [
            name for name, tool in result["tools"].items() if not tool["available"]
        ]
        if missing:
            raise RuntimeError(
                "Unavailable or incompatible tools: "
                + ", ".join(missing)
                + ". Run npm run engineering:bootstrap and engineering:doctor; see toolchain.json"
            )
        result = {"status": "passed", "scope": "Pinned executable versions validated"}
    elif stage == "native_design":
        _board, native = fixture.export_hardware(out, contract)
        result = dict(
            status="passed_with_warnings"
            if native["erc"]["warnings"] + native["drc"]["warnings"]
            else "passed",
            **native,
        )
        if native["erc"]["errors"] + native["drc"]["errors"]:
            raise RuntimeError(
                "Native ERC/DRC errors prevent successful execution; inspect verification reports"
            )
    elif stage == "simulation":
        result = fixture.simulate(
            out, common.read_json(out / "board-geometry.json"), contract
        )
    elif stage == "firmware":
        result = fixture.build_firmware(out, contract)
    elif stage == "mechanics":
        result = fixture.mechanics(out)
    elif stage == "debugger_configuration":
        approved_run(
            [
                common.require("openocd"),
                "-f",
                "interface/stlink.cfg",
                "-f",
                "target/stm32f0x.cfg",
                "-c",
                "shutdown",
            ],
            log=out / "logs/openocd-configuration.log",
        )
        result = {"status": "passed", "physical_connection": "not tested"}
    else:
        raise ValueError("Unknown reviewed stage")
    write_json(out / f"stage-{stage}.json", result)


if __name__ == "__main__":
    stage, destination, fingerprint = sys.argv[1:]
    execute(stage, ROOT, Path(destination), fingerprint)
