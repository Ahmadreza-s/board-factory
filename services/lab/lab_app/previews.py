"""A small inspection allowlist, distinct from approved manufacturing delivery."""

from board_engineering.store import Conflict

from .models import LabPreview, LabPreviews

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


def current_asset(store, run, kind):
    if kind not in PREVIEWS:
        raise KeyError(kind)
    attempt = run.attempts[-1].id if run.attempts else None
    name = PREVIEWS[kind][1]
    return next(
        (
            a
            for a in run.artifacts
            if a.attempt_id == attempt and a.path.split("/outputs/", 1)[-1] == name
        ),
        None,
    )


def list_previews(store, run_id):
    run = store.run(run_id)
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
    if item.bytes > MAX_PREVIEW_BYTES:
        raise Conflict("The current inspection preview exceeds the bounded viewer size")
    # A purpose-specific inspection path can show only these known preview assets.
    # It never unlocks the original native package or arbitrary artifact IDs.
    path = store.engine.checked_artifact_path(item.model_dump(mode="json"))
    payload = path.read_bytes()
    import hashlib

    if len(payload) != item.bytes or hashlib.sha256(payload).hexdigest() != item.sha256:
        raise Conflict("Preview changed while being read")
    return payload, item, PREVIEWS[kind][2]
