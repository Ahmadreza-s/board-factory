"""Reviewed registry. A manifest cannot install code or grant additional tools."""

import json

from .config import ROOT, digest, file_hash, source_files
from .models import EngineeringDesign, SkillManifest

TOOLS = {
    "kicad-cli",
    "ngspice",
    "freecadcmd",
    "arm-none-eabi-gcc",
    "arm-none-eabi-objcopy",
    "arm-none-eabi-objdump",
    "arm-none-eabi-nm",
    "arm-none-eabi-readelf",
    "cmake",
    "ninja",
    "openocd",
    "python3.12",
    "git",
}
PRE = {"exact-reviewed-fixture", "input-snapshot-valid", "pinned-toolchain-ready"}
POST = {
    "zero-native-errors",
    "connectivity-agrees",
    "reset-rc-within-limits",
    "firmware-target-agrees",
    "mechanical-solids-valid",
    "manifest-complete",
}
PILOT_TOOLS = TOOLS | {"kicad-python", "freerouting", "cc"}
PILOT_PRE = {
    "complete-supported-requirements",
    "controlled-library-valid",
    "input-snapshot-valid",
    "pinned-toolchain-ready",
}
PILOT_POST = {
    "minimum-system-valid",
    "zero-native-errors",
    "connectivity-agrees",
    "supported-simulation",
    "firmware-target-agrees",
    "portable-firmware-tested",
    "firmware-reproducible",
    "mechanical-solids-valid",
    "cam-readback-agrees",
    "layout-quality-valid",
    "review-record-bound",
    "manifest-complete",
}


class Registry:
    def __init__(self, root=ROOT):
        self.root = root

    def skill(self, skill_id="stm32-reference-verify"):
        if skill_id not in ("stm32-reference-verify", "stm32-sensor-control"):
            raise ValueError("Unregistered engineering skill")
        manifest = SkillManifest.model_validate_json(
            (self.root / "engineering-skills" / skill_id / "skill.json").read_text()
        )
        tools, pre, post, handler = (
            (TOOLS, PRE, POST, "fixed-stm32-v1")
            if skill_id == "stm32-reference-verify"
            else (PILOT_TOOLS, PILOT_PRE, PILOT_POST, "stm32-pilot-v1")
        )
        if (
            manifest.id != skill_id
            or manifest.handler != handler
            or set(manifest.allowed_tools) != tools
            or set(manifest.preconditions) != pre
            or set(manifest.postconditions) != post
        ):
            raise ValueError("Skill capabilities differ from the reviewed handler")
        return manifest

    def fixture(self):
        return EngineeringDesign.model_validate_json(
            (self.root / "engineering/fixtures/stm32-reference.design.json").read_text()
        )

    def bundle(self, request):
        skill = self.skill(request.skill_id)
        if request.skill_id == "stm32-sensor-control":
            from .intake import assess

            if request.prompt_request is None:
                raise ValueError(
                    "A source-backed prompt request is required for synthesis"
                )
            assessment = assess(request.prompt_request, self.root)
            if assessment.status != "ready" or assessment.design != request.design:
                raise ValueError(
                    "Prompt has blocking requirements or the supplied design differs from the reviewed synthesis; run intake again"
                )
        elif request.design != self.fixture() or request.prompt_request is not None:
            raise ValueError(
                "The reference skill executes only its unchanged reviewed fixture"
            )
        paths = [
            self.root / "engineering/toolchain.lock.json",
            self.root / "services/engineering/requirements.lock.txt",
            self.root / "engineering/routing.lock.json",
            self.root / "engineering/pilot-profile.json",
        ]
        for name in [
            "engineering/reference-stm32",
            "engineering/pilot-firmware",
            "engineering/evaluation",
            "engineering/fixtures",
            "engineering/contracts",
            "engineering-skills",
            "engineering/library/v1",
            "scripts/engineering",
            "services/engineering/board_engineering",
            "services/lab/lab_app",
        ]:
            paths.extend(
                p
                for p in source_files(self.root / name)
                if name != "services/lab/lab_app"
                or p.suffix in {".py", ".json", ".sql", ".toml"}
            )
        files = []
        for path in sorted(set(paths)):
            if path.is_symlink() or not path.resolve().is_relative_to(
                self.root.resolve()
            ):
                raise ValueError("Reviewed dependencies cannot escape the project")
            files.append(
                {
                    "path": path.relative_to(self.root).as_posix(),
                    "sha256": file_hash(path),
                }
            )
        return {
            "schema_version": 1,
            "request": request.model_dump(mode="json"),
            "skill": skill.model_dump(mode="json"),
            "files": files,
        }


def verify_snapshot(inputs, expected_hash):
    bundle = json.loads((inputs / "bundle.json").read_text())
    if digest(bundle) != expected_hash:
        raise ValueError("Input bundle hash mismatch")
    expected_files = {item["path"] for item in bundle["files"]} | {
        "bundle.json",
        "design.json",
    }
    actual_files = {p.relative_to(inputs).as_posix() for p in source_files(inputs)}
    if actual_files != expected_files:
        raise ValueError("Input dependency inventory differs from the frozen bundle")
    for item in bundle["files"]:
        path = inputs / item["path"]
        if (
            path.is_symlink()
            or not path.resolve().is_relative_to(inputs.resolve())
            or file_hash(path) != item["sha256"]
        ):
            raise ValueError(f"Input dependency hash mismatch: {item['path']}")
    if json.loads((inputs / "design.json").read_text()) != bundle["request"]["design"]:
        raise ValueError("Design snapshot differs from the accepted request")
    return bundle
