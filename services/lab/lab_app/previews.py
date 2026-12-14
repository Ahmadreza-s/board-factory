"""A small inspection allowlist, distinct from approved manufacturing delivery."""

import hashlib
import math
import re
import sys
from xml.etree import ElementTree

from board_engineering.store import Conflict

from .models import LabPreview, LabPreviews, NativeSchematicLayout, SchematicRegions

PREVIEWS = {
    "schematic": (
        "Native schematic · inspection",
        "preview/schematic/sensor-control.svg",
        "image/svg+xml",
    ),
    "pcb": (
        "Native PCB · inspection",
        "preview/pcb/sensor-control.svg",
        "image/svg+xml",
    ),
    "pcb_back": (
        "Native PCB · bottom copper inspection",
        "preview/pcb/sensor-control-back.svg",
        "image/svg+xml",
    ),
    "assembly": (
        "Board assembly · inspection only",
        "mechanical/board-assembly.glb",
        "model/gltf-binary",
    ),
    "mechanical": (
        "Enclosure tray · inspection only",
        "mechanical/tray.stl",
        "model/stl",
    ),
}
MAX_PREVIEW_BYTES = 12 * 1024 * 1024
MAX_LAYOUT_BYTES = 128 * 1024
SCHEMATIC_LAYOUT = "preview/schematic/layout.json"
SVG_11_DOCTYPE = re.compile(
    r'<!DOCTYPE[ \t\r\n]+svg[ \t\r\n]+PUBLIC[ \t\r\n]+"-//W3C//DTD SVG 1\.1//EN"'
    r'[ \t\r\n]+"http://www\.w3\.org/Graphics/SVG/1\.1/DTD/svg11\.dtd"[ \t\r\n]*>'
)


def native_svg_root(payload):
    # KiCad emits this exact public declaration. ElementTree does not fetch its
    # external DTD; all custom declarations and internal entity definitions are
    # rejected before parsing. Hashes and served SVG bytes remain untouched.
    source = payload.decode("utf-8-sig")
    if "\0" in source:
        raise ValueError("Native SVG inspection requires UTF-8 without NUL bytes")
    lowered = source.casefold()
    declarations = lowered.count("<!doctype")
    if "<!entity" in lowered or (
        declarations and (declarations != 1 or SVG_11_DOCTYPE.search(source) is None)
    ):
        raise ValueError("Unsupported SVG document declarations")
    return ElementTree.fromstring(payload)


def current_indexed_asset(run, name):
    attempt = run.attempts[-1].id if run.attempts else None
    return next(
        (
            a
            for a in run.artifacts
            if a.attempt_id == attempt and a.path.split("/outputs/", 1)[-1] == name
        ),
        None,
    )


def current_asset(store, run, kind):
    if kind not in PREVIEWS:
        raise KeyError(kind)
    return current_indexed_asset(run, PREVIEWS[kind][1])


def checked_bytes(store, item, limit):
    if item.bytes > limit:
        raise Conflict("The current inspection preview exceeds the bounded viewer size")
    path = store.engine.checked_artifact_path(item.model_dump(mode="json"))
    payload = path.read_bytes()
    if len(payload) != item.bytes or hashlib.sha256(payload).hexdigest() != item.sha256:
        raise Conflict("Preview changed while being read")
    return payload


def schematic_regions(store, run):
    item = current_indexed_asset(run, SCHEMATIC_LAYOUT)
    if item is None:
        return None
    try:
        layout = NativeSchematicLayout.model_validate_json(
            checked_bytes(store, item, MAX_LAYOUT_BYTES)
        )
        svg = current_asset(store, run, "schematic")
        native = current_indexed_asset(run, "electronics/sensor-control.kicad_sch")
        if svg is None or native is None:
            raise ValueError(
                "The schematic index has no matching indexed SVG/native source"
            )
        svg_bytes = checked_bytes(store, svg, MAX_PREVIEW_BYTES)
        native_bytes = checked_bytes(store, native, MAX_PREVIEW_BYTES)
        if (
            layout.design_revision != run.design_revision
            or layout.preview_sha256 != svg.sha256
            or layout.schematic_sha256 != native.sha256
        ):
            raise ValueError(
                "The schematic index differs from its current native sources"
            )
        root = native_svg_root(svg_bytes)
        if root.tag.rsplit("}", 1)[-1] != "svg":
            raise ValueError("The indexed preview is not an SVG document")
        view_box = [float(value) for value in root.attrib["viewBox"].split()]
        if len(view_box) != 4 or any(
            not math.isfinite(actual) or abs(actual - expected) > 1e-6
            for actual, expected in zip(view_box, layout.view_box)
        ):
            raise ValueError("The index view box differs from the actual SVG")
        sys.path.insert(0, str(store.settings.root / "scripts/engineering"))
        from pilot_sexpr import child, children, loads

        native_document = loads(native_bytes.decode())
        paper = child(native_document, "paper")[1]
        if paper != layout.paper:
            raise ValueError("The index paper differs from the actual native schematic")
        design = store.plan_for_run(run.id).assessment.design
        references = {part.reference for part in design.parts} if design else set()
        native_references = {
            prop[2]
            for symbol in children(native_document, "symbol")
            for prop in children(symbol, "property")
            if prop[1] == "Reference"
        }
        references &= native_references
        if any(not set(region.references) <= references for region in layout.regions):
            raise ValueError("A schematic region references an unknown component")
        return SchematicRegions(
            **layout.model_dump(mode="json"),
            run_id=run.id,
            project_id=run.project_id,
            project_version=run.project_version,
            index_sha256=item.sha256,
        )
    except (
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        ElementTree.ParseError,
    ) as error:
        raise Conflict(
            "The indexed schematic regions failed source validation"
        ) from error


def list_previews(store, run_id):
    run = store.run(run_id)
    regions = schematic_regions(store, run)
    items = []
    for kind, (title, _name, media) in PREVIEWS.items():
        item = current_asset(store, run, kind)
        items.append(
            LabPreview(
                kind=kind,
                title=title,
                available=item is not None and item.bytes <= MAX_PREVIEW_BYTES,
                download_path=f"/runs/{run_id}/previews/{kind}"
                if item is not None and item.bytes <= MAX_PREVIEW_BYTES
                else None,
                sha256=item.sha256 if item is not None else None,
                bytes=item.bytes if item is not None else None,
                media_type=media if item is not None else None,
                inspection_only=True,
                regions=regions if kind == "schematic" else None,
            )
        )
    return LabPreviews(
        run_id=run_id,
        project_id=run.project_id,
        project_version=run.project_version,
        design_revision=run.design_revision,
        previews=items,
    )


def get_preview(store, run_id, kind):
    run = store.run(run_id)
    item = current_asset(store, run, kind)
    if item is None:
        raise KeyError(kind)
    if kind == "schematic":
        schematic_regions(store, run)
    # A purpose-specific inspection path can show only these known preview assets.
    # It never unlocks the original native package or arbitrary artifact IDs.
    payload = checked_bytes(store, item, MAX_PREVIEW_BYTES)
    return payload, item, PREVIEWS[kind][2]
