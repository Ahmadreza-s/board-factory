"""Install the approved local toolchain; no administrator-only demo installation."""

import argparse
import platform
import shutil
import subprocess
from pathlib import Path

from common import ROOT, TOOLS, read_json, run, sha256


def install_image(name, spec):
    target = TOOLS / "apps" / ("KiCad" if name == "kicad" else "FreeCAD.app")
    if target.exists():
        print(f"{name}: existing project application at {target}", flush=True)
        return
    cache = TOOLS / "downloads"
    cache.mkdir(parents=True, exist_ok=True)
    image = cache / Path(spec["url"]).name
    # Homebrew verifies the same official image while fetching; reuse it when present.
    cached = subprocess.run(
        ["brew", "--cache", "--cask", name], text=True, capture_output=True, check=True
    ).stdout.strip()
    if Path(cached).is_file() and sha256(Path(cached)) == spec["sha256"]:
        image = Path(cached)
    elif not image.is_file() or sha256(image) != spec["sha256"]:
        print(f"Downloading pinned {name} {spec['version']}", flush=True)
        run(
            [
                "curl",
                "--fail",
                "--location",
                "--retry",
                "3",
                "--connect-timeout",
                "20",
                "--output",
                image,
                spec["url"],
            ],
            timeout=14400,
        )
    if sha256(image) != spec["sha256"]:
        raise RuntimeError(f"{name}: downloaded image checksum mismatch")
    mount = TOOLS / "mounts" / name
    mount.mkdir(parents=True, exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    print(f"Installing verified {name} {spec['version']} into {target}", flush=True)
    run(
        ["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image],
        timeout=180,
    )
    try:
        source = mount / ("KiCad" if name == "kicad" else "FreeCAD.app")
        if not source.exists():
            raise RuntimeError(
                f"Expected application missing from {name} image: {source}"
            )
        staging = target.with_name(target.name + ".installing")
        if staging.exists():
            shutil.rmtree(staging)
        run(["ditto", source, staging], timeout=900)
        staging.rename(target)
    finally:
        run(["hdiutil", "detach", mount], timeout=120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--applications-only", action="store_true")
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise SystemExit(
            "This bootstrap targets Apple Silicon macOS. Other hosts can set explicit executable overrides; run the doctor to verify them."
        )
    if not shutil.which("brew"):
        raise SystemExit(
            "Homebrew is required. Install it from https://brew.sh/ and rerun."
        )
    lock = read_json(ROOT / "engineering/toolchain.lock.json")
    if not args.applications_only:
        print(
            "Installing open-source command-line dependencies with Homebrew", flush=True
        )
        run(
            ["brew", "install", *lock["formulae"]],
            timeout=14400,
            env={"HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_INSTALL_CLEANUP": "1"},
        )
    for name, spec in lock["applications"].items():
        install_image(name, spec)
    for name, spec in lock["source_dependencies"].items():
        target = TOOLS / name
        if not target.exists():
            target.mkdir(parents=True)
            run(["git", "init", target])
            run(["git", "-C", target, "remote", "add", "origin", spec["url"]])
            run(
                [
                    "git",
                    "-C",
                    target,
                    "fetch",
                    "--depth",
                    "1",
                    "origin",
                    spec["revision"],
                ],
                timeout=600,
            )
            run(["git", "-C", target, "checkout", "--detach", "FETCH_HEAD"])
        revision = run(["git", "-C", target, "rev-parse", "HEAD"])["output"].strip()
        if revision != spec["revision"]:
            raise RuntimeError(f"{name}: source revision differs from toolchain lock")
    if not args.applications_only:
        from bootstrap_routing import install

        install()
    print(
        "Run npm run engineering:doctor to record and verify executable capabilities.",
        flush=True,
    )


if __name__ == "__main__":
    main()
