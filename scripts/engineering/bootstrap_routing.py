"""Install the checksum-pinned open-source native Freerouting CLI."""

import hashlib
import json
import platform
import shutil
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def install():
    spec = json.loads((ROOT / "engineering/routing.lock.json").read_text())
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError(
            "The validated routing bootstrap targets macOS arm64; configure an explicitly validated freerouting CLI on other hosts"
        )
    archive = ROOT / ".tools/downloads" / spec["archive"]
    archive.parent.mkdir(parents=True, exist_ok=True)
    if not archive.exists():
        with (
            urllib.request.urlopen(spec["url"], timeout=120) as response,
            archive.open("wb") as stream,
        ):
            shutil.copyfileobj(response, stream)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != spec["sha256"]:
        raise ValueError("Freerouting archive checksum mismatch")
    target = ROOT / ".tools/freerouting"
    target.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as source:
        source.extractall(target, filter="data")
    executable = target / spec["executable"]
    if not executable.is_file():
        raise ValueError("Routing archive did not contain the pinned CLI")
    executable.chmod(0o755)
    print(f"Freerouting installed: {executable}")


if __name__ == "__main__":
    install()
