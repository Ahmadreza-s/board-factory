"""Local engineering tool discovery and recorded, bounded subprocess execution."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ROOT / ".tools"
REFERENCE = ROOT / "engineering" / "reference-stm32"


def read_json(path: Path):
    return json.loads(path.read_text())


def write_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n")


def sha256(path: Path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def discover(name: str) -> Path | None:
    override = os.environ.get(override_name(name))
    if override:
        candidate = Path(override)
        return (
            candidate.resolve()
            if candidate.is_file() and os.access(candidate, os.X_OK)
            else None
        )
    candidates = []
    executable = shutil.which(name)
    if executable:
        candidates.append(Path(executable))
    if name == "kicad-cli":
        candidates += [
            TOOLS / "apps/KiCad/KiCad.app/Contents/MacOS/kicad-cli",
            Path("/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"),
        ]
    elif name == "freecadcmd":
        for app in [TOOLS / "apps/FreeCAD.app", Path("/Applications/FreeCAD.app")]:
            for suffix in [
                "Contents/Resources/bin/FreeCADCmd",
                "Contents/Resources/bin/freecadcmd",
                "Contents/MacOS/FreeCADCmd",
                "Contents/MacOS/freecadcmd",
            ]:
                candidates.append(app / suffix)
    elif name == "python3.12":
        candidates.append(Path("/opt/homebrew/bin/python3.12"))
    elif name == "kicad-python":
        candidates.append(
            TOOLS
            / "apps/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/3.9/bin/python3.9"
        )
    elif name == "freerouting":
        candidates.append(TOOLS / "freerouting/freerouting-cli")
    return next(
        (
            candidate.resolve()
            for candidate in candidates
            if candidate.is_file() and os.access(candidate, os.X_OK)
        ),
        None,
    )


def require(name: str) -> str:
    executable = discover(name)
    if executable is None:
        raise RuntimeError(
            f"{name} is unavailable. Run npm run engineering:bootstrap or set {override_name(name)} to its executable."
        )
    return str(executable)


def override_name(name: str):
    return "BOARD_FACTORY_" + re.sub(r"[^A-Z0-9]", "_", name.upper())


def run(
    command, *, cwd=None, timeout=180, log: Path | None = None, allowed=(0,), env=None
):
    args = [str(arg) for arg in command]
    started = time.monotonic()
    child_env = dict(os.environ)
    child_env["LC_ALL"] = "C"
    if env:
        child_env.update({str(key): str(value) for key, value in env.items()})
    if Path(args[0]).name == "kicad-cli":
        share = Path(args[0]).parent.parent / "SharedSupport"
        if (share / "symbols").is_dir() and (share / "footprints").is_dir():
            child_env["KICAD10_SYMBOL_DIR"] = str(share / "symbols")
            child_env["KICAD10_FOOTPRINT_DIR"] = str(share / "footprints")
    # The durable service supervises the complete stage process group. Joining it
    # lets its watchdog also stop compiler/CAD descendants after worker death.
    managed_group = os.environ.get("BOARD_FACTORY_MANAGED_PROCESS_GROUP") == "1"
    process = subprocess.Popen(
        args,
        cwd=cwd or ROOT,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
        env=child_env,
        start_new_session=not managed_group,
    )
    try:
        output, _ = process.communicate(timeout=timeout)
    except (subprocess.TimeoutExpired, KeyboardInterrupt) as error:
        if managed_group:
            process.terminate()
        else:
            os.killpg(process.pid, signal.SIGTERM)
        try:
            output, _ = process.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            if managed_group:
                process.kill()
            else:
                os.killpg(process.pid, signal.SIGKILL)
            output, _ = process.communicate()
        if log:
            log.parent.mkdir(parents=True, exist_ok=True)
            log.write_text(output + "\nExecution interrupted or timed out.\n")
        raise RuntimeError(f"Interrupted or timed out: {args[0]}") from error
    result = {
        "command": args,
        "exit_code": process.returncode,
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "output": output,
    }
    if log:
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text(output)
        write_json(
            log.with_suffix(".command.json"),
            {key: value for key, value in result.items() if key != "output"},
        )
    if process.returncode not in allowed:
        raise RuntimeError(
            f"{Path(args[0]).name} exited with {process.returncode}:\n{output[-3000:]}"
        )
    return result
