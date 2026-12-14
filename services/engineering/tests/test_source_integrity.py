"""Transient desktop files do not change a source revision; real edits still do."""

import json
import shutil

import pytest
from board_engineering.config import ROOT, Settings, digest, source_files
from board_engineering.migrate import reference_design
from board_engineering.models import RunCreate
from board_engineering.registry import Registry, verify_snapshot
from board_engineering.store import Store


def copied_reference(tmp_path):
    shutil.copytree(
        ROOT / "engineering/reference-stm32",
        tmp_path / "engineering/reference-stm32",
    )
    helper = tmp_path / "scripts/engineering/kicad_data.py"
    helper.parent.mkdir(parents=True)
    shutil.copyfile(ROOT / "scripts/engineering/kicad_data.py", helper)
    return tmp_path


@pytest.mark.parametrize(
    "relative",
    [
        ".DS_Store",
        "hardware/lib/.DS_Store",
        "hardware/._native-board",
        "hardware/Thumbs.db",
        "hardware/desktop.ini",
        "firmware/__pycache__/module.pyc",
        "firmware/compiled.pyo",
        ".AppleDouble/native-board",
        ".pytest_cache/v/cache",
        ".ruff_cache/content",
    ],
)
def test_os_metadata_does_not_change_reference_revision(tmp_path, relative):
    root = copied_reference(tmp_path)
    before = reference_design(root)
    path = root / "engineering/reference-stm32" / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"Desktop metadata, not engineering source")
    assert reference_design(root) == before


def test_native_source_edit_still_changes_reference_revision(tmp_path):
    root = copied_reference(tmp_path)
    before = reference_design(root)
    board = next((root / "engineering/reference-stm32/hardware").glob("*.kicad_pcb"))
    board.write_text(board.read_text() + "\n")
    after = reference_design(root)
    assert before.revision != after.revision
    assert before.geometry == after.geometry
    assert all(part.library_revision == after.revision for part in after.parts)


def test_source_listing_does_not_hide_unknown_files_or_accept_links(tmp_path):
    (tmp_path / "README.md").write_text("reviewed information")
    (tmp_path / ".engineering-note").write_text("genuine input")
    (tmp_path / "extra.kicad_pcb").write_text("new source")
    assert {p.name for p in source_files(tmp_path)} == {
        "README.md",
        ".engineering-note",
        "extra.kicad_pcb",
    }
    (tmp_path / "linked.kicad_pcb").symlink_to(tmp_path / "extra.kicad_pcb")
    with pytest.raises(ValueError, match="symbolic"):
        list(source_files(tmp_path))


def bundle_root(tmp_path):
    for directory in (
        "engineering",
        "engineering-skills",
        "scripts/engineering",
        "services/engineering/board_engineering",
    ):
        shutil.copytree(
            ROOT / directory,
            tmp_path / directory,
            ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"),
        )
    shutil.copyfile(
        ROOT / "services/engineering/requirements.lock.txt",
        tmp_path / "services/engineering/requirements.lock.txt",
    )
    return tmp_path


def test_frozen_bundles_ignore_noise_and_bind_new_lab_sources(tmp_path):
    root = bundle_root(tmp_path)
    registry = Registry(root)
    request = RunCreate(skill_id="stm32-reference-verify", design=registry.fixture())
    lab = root / "services/lab/lab_app"
    lab.mkdir(parents=True)
    (lab / "api.py").write_text("APPLICATION_VERSION = 1\n")
    before = registry.bundle(request)
    assert "services/lab/lab_app/api.py" in {item["path"] for item in before["files"]}
    (lab / ".DS_Store").write_bytes(b"Finder metadata")
    (lab / "scratch.tmp").write_bytes(b"Not executable product source")
    cache = lab / "__pycache__/api.pyc"
    cache.parent.mkdir()
    cache.write_bytes(b"Python bytecode")
    assert registry.bundle(request) == before
    (lab / "api.py").write_text("APPLICATION_VERSION = 2\n")
    assert digest(registry.bundle(request)) != digest(before)


def test_snapshot_allows_desktop_noise_but_rejects_extra_native_inputs(tmp_path):
    root = bundle_root(tmp_path / "source")
    registry = Registry(root)
    request = RunCreate(skill_id="stm32-reference-verify", design=registry.fixture())
    store = Store(Settings(root=root, data=tmp_path / "data"))
    accepted, _ = store.create(
        request.model_dump(mode="json"),
        registry.bundle(request),
        reviewer="Source integrity test",
    )
    inputs = store.settings.data / "runs" / accepted["id"] / "inputs"
    (inputs / ".DS_Store").write_bytes(b"OS metadata")
    assert verify_snapshot(inputs, accepted["input_hash"])
    (inputs / "injected.kicad_pcb").write_text("unreviewed native file")
    with pytest.raises(ValueError, match="inventory"):
        verify_snapshot(inputs, accepted["input_hash"])


def test_reference_fixture_matches_clean_source():
    fixture = json.loads(
        (ROOT / "engineering/fixtures/stm32-reference.design.json").read_text()
    )
    assert reference_design().model_dump(mode="json") == fixture
