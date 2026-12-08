"""Report actual executable availability; missing required tools return failure."""

import argparse
import platform
from datetime import UTC, datetime

from common import ROOT, discover, read_json, run, write_json

COMMANDS = {
    "kicad-cli": ["version"],
    "ngspice": ["--version"],
    "freecadcmd": ["--version"],
    "arm-none-eabi-gcc": ["--version"],
    "arm-none-eabi-objcopy": ["--version"],
    "arm-none-eabi-objdump": ["--version"],
    "arm-none-eabi-nm": ["--version"],
    "arm-none-eabi-readelf": ["--version"],
    "cmake": ["--version"],
    "ninja": ["--version"],
    "openocd": ["--version"],
    "python3.12": ["--version"],
}


def inspect_tools(names=None):
    result = {
        "schema_version": 1,
        "checked_at": datetime.now(UTC).isoformat(),
        "system": platform.system(),
        "architecture": platform.machine(),
        "tools": {},
    }
    lock = read_json(ROOT / "engineering/toolchain.lock.json")
    for name, arguments in COMMANDS.items():
        if names is not None and name not in names:
            continue
        executable = discover(name)
        item = {"path": str(executable) if executable else None, "available": False}
        if executable:
            try:
                response = run([executable, *arguments], timeout=30)
                item.update(available=True, version_output=response["output"].strip())
                expected = lock.get("validated_tool_versions", {}).get(name)
                if expected and expected not in item["version_output"]:
                    item.update(
                        available=False,
                        error="Tool version differs from the validated lock; revalidate before updating it",
                    )
                application = {"kicad-cli": "kicad", "freecadcmd": "freecad"}.get(name)
                if (
                    application
                    and lock["applications"][application]["version"]
                    not in item["version_output"]
                ):
                    item.update(
                        available=False,
                        error="Installed application version differs from the validated toolchain lock",
                    )
            except RuntimeError as error:
                item["error"] = str(error)
        result["tools"][name] = item
    result["ready"] = all(item["available"] for item in result["tools"].values())
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=str, default="dist/engineering/toolchain.json")
    args = parser.parse_args()
    result = inspect_tools()
    output = (ROOT / args.output).resolve()
    write_json(output, result)
    for name, item in result["tools"].items():
        print(
            f"{'READY' if item['available'] else 'MISSING'} {name}: {item['path'] or 'not found'}"
        )
    print(f"Toolchain record: {output}")
    raise SystemExit(0 if result["ready"] else 1)


if __name__ == "__main__":
    main()
