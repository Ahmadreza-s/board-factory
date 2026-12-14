import hashlib
import json
from pathlib import Path

import pytest
from test_projects import accepted

KICAD_DOCTYPE = (
    b' <!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" \n'
    b' "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"> \n'
)


def publish_regions(
    client, app, change=None, include_index=True, padding=0, svg_prefix=b""
):
    project, _plan, run = accepted(client)
    engine = app.state.lab.engine
    job = engine.claim("schematic-region-fixture")
    base = (
        engine.settings.data
        / "runs"
        / job["run_id"]
        / "attempts"
        / job["attempt_id"]
        / "outputs"
    )
    svg = (
        svg_prefix + b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 297"/>'
    )
    schematic = (
        '(kicad_sch (paper "A3") '
        + " ".join(
            f'(symbol (property "Reference" "{ref}"))'
            for ref in ("U1", "U2", "C1", "C2", "C3", "C4")
        )
        + ")"
    ).encode()
    layout = {
        "schema_version": 1,
        "design_revision": run["design_revision"],
        "preview_sha256": hashlib.sha256(svg).hexdigest(),
        "schematic_sha256": hashlib.sha256(schematic).hexdigest(),
        "paper": "A3",
        "view_box": [0.0, 0.0, 420.0, 297.0],
        "default_region_id": "controller",
        "regions": [
            {
                "id": "controller",
                "title": "Controller and local decoupling",
                "bounds": [20.0, 20.0, 170.0, 90.0],
                "references": ["U1", "C3", "C4"],
            },
            {
                "id": "power",
                "title": "Regulated supply",
                "bounds": [210.0, 20.0, 150.0, 70.0],
                "references": ["U2", "C1", "C2"],
            },
        ],
    }
    if change:
        change(layout)
    payloads = {
        "preview/schematic/sensor-control.svg": svg,
        "electronics/sensor-control.kicad_sch": schematic,
    }
    if include_index:
        payloads["preview/schematic/layout.json"] = (
            json.dumps(layout).encode() + b" " * padding
        )
    files = {}
    for relative, payload in payloads.items():
        path = base / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        files[relative] = path
    engine.finish(
        job,
        "failed",
        error="Synthetic inspection fixture, not native engineering success",
        files=list(files.values()),
    )
    return project, run, layout, files


def test_native_regions_are_source_checked_bound_to_run_and_inspection_only(
    client, app
):
    project, run, layout, files = publish_regions(client, app)
    manifest = client.get(f"/runs/{run['id']}/previews").json()
    assert len(manifest["previews"]) == 5
    descriptor = next(p for p in manifest["previews"] if p["kind"] == "schematic")
    regions = descriptor["regions"]
    assert regions["run_id"] == run["id"] and regions["project_id"] == project["id"]
    assert regions["project_version"] == project["version"]
    assert regions["preview_sha256"] == descriptor["sha256"]
    assert regions["design_revision"] == manifest["design_revision"]
    assert (
        regions["index_sha256"]
        == hashlib.sha256(
            files["preview/schematic/layout.json"].read_bytes()
        ).hexdigest()
    )
    assert regions["regions"] == layout["regions"]
    assert regions["default_region_id"] == "controller"
    assert all(
        p["regions"] is None for p in manifest["previews"] if p is not descriptor
    )
    response = client.get(f"/runs/{run['id']}/previews/schematic/regions")
    assert response.status_code == 200 and response.json() == regions
    assert response.headers["x-lab-preview"] == "inspection-only"
    assert (
        response.headers["etag"]
        == '"' + hashlib.sha256(response.content).hexdigest() + '"'
    )
    assert client.get(f"/runs/{run['id']}/previews/schematic").status_code == 200
    record = client.get(f"/runs/{run['id']}").json()
    source = next(
        a
        for a in record["artifacts"]
        if a["path"].endswith("/sensor-control.kicad_sch")
    )
    assert source["export_locked"]
    assert client.get(f"/runs/{run['id']}/artifacts/{source['id']}").status_code == 409


def test_actual_kicad_svg_fixture_parses_without_external_dtd_fetch_or_byte_changes(
    monkeypatch,
):
    import gzip
    import socket

    from lab_app.previews import native_svg_root

    def forbidden(*_args, **_kwargs):
        raise AssertionError("SVG inspection must not fetch an external DTD")

    monkeypatch.setattr(socket, "create_connection", forbidden)
    path = Path(__file__).with_name("fixtures") / "kicad-10.0.8-native-schematic.svg.gz"
    payload = gzip.decompress(path.read_bytes())
    assert len(payload) == 688155
    assert hashlib.sha256(payload).hexdigest() == (
        "35216293c08dcb5fc797f4007ba47e093fc90a96d9b17e7b4005d89f1ac3ae90"
    )
    assert KICAD_DOCTYPE in payload
    root = native_svg_root(payload)
    assert root.attrib["viewBox"] == "0.0000 0.0000 297.0022 210.0072"
    assert hashlib.sha256(payload).hexdigest() == (
        "35216293c08dcb5fc797f4007ba47e093fc90a96d9b17e7b4005d89f1ac3ae90"
    )


def test_real_native_doctype_allows_bound_api_inspection_with_original_svg_bytes(
    client, app
):
    prefix = b'<?xml version="1.0" standalone="no"?>\n' + KICAD_DOCTYPE
    _project, run, _layout, files = publish_regions(client, app, svg_prefix=prefix)
    manifest = client.get(f"/runs/{run['id']}/previews")
    assert manifest.status_code == 200
    response = client.get(f"/runs/{run['id']}/previews/schematic")
    assert response.status_code == 200
    assert (
        response.content == files["preview/schematic/sensor-control.svg"].read_bytes()
    )
    assert response.content.startswith(prefix)
    assert (
        client.get(f"/runs/{run['id']}/previews/schematic/regions").status_code == 200
    )


def test_encoded_internal_dtd_cannot_bypass_utf8_declaration_checks():
    from lab_app.previews import native_svg_root

    payload = (
        '<?xml version="1.0" encoding="UTF-16"?>'
        '<!DOCTYPE svg [<!ENTITY expansion "untrusted">]>'
        '<svg xmlns="http://www.w3.org/2000/svg">&expansion;</svg>'
    ).encode("utf-16-le")
    with pytest.raises(ValueError, match="UTF-8"):
        native_svg_root(payload)


@pytest.mark.parametrize(
    "declaration",
    [
        b'<!DOCTYPE svg SYSTEM "https://untrusted.example/svg.dtd">',
        b'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "file:///etc/passwd">',
        b'<!DOCTYPE svg [<!ENTITY local SYSTEM "file:///etc/passwd">]>',
        b"<!DOCTYPE svg [<!ELEMENT svg ANY>]>",
        KICAD_DOCTYPE.replace(b">", b" []>"),
        KICAD_DOCTYPE + KICAD_DOCTYPE,
        b'<!ENTITY expansion "unexpected">',
    ],
)
def test_custom_external_or_internal_svg_declarations_fail_closed(
    client, app, declaration
):
    _project, run, _layout, _files = publish_regions(
        client, app, svg_prefix=declaration
    )
    assert client.get(f"/runs/{run['id']}/previews").status_code == 409
    assert client.get(f"/runs/{run['id']}/previews/schematic").status_code == 409
    assert (
        client.get(f"/runs/{run['id']}/previews/schematic/regions").status_code == 409
    )


def test_historical_schematic_without_index_remains_viewable_with_null_regions(
    client, app
):
    _project, run, _layout, _files = publish_regions(client, app, include_index=False)
    response = client.get(f"/runs/{run['id']}/previews")
    assert response.status_code == 200
    assert all(p["regions"] is None for p in response.json()["previews"])
    assert client.get(f"/runs/{run['id']}/previews/schematic").status_code == 200
    assert (
        client.get(f"/runs/{run['id']}/previews/schematic/regions").status_code == 404
    )


def test_native_index_may_omit_default_focus_without_browser_guessed_metadata(
    client, app
):
    _project, run, _layout, _files = publish_regions(
        client, app, change=lambda layout: layout.pop("default_region_id")
    )
    response = client.get(f"/runs/{run['id']}/previews/schematic/regions")
    assert response.status_code == 200 and response.json()["default_region_id"] is None
    assert (
        client.post(
            f"/runs/{run['id']}/previews/schematic/regions",
            json={"regions": [{"bounds": [0, 0, 1, 1]}]},
        ).status_code
        == 405
    )


@pytest.mark.parametrize(
    "change",
    [
        lambda x: x.update(preview_sha256="a" * 64),
        lambda x: x.update(schematic_sha256="b" * 64),
        lambda x: x.update(design_revision="another-revision"),
        lambda x: x.update(paper="A4"),
        lambda x: x.update(view_box=[0.0, 0.0, 430.0, 297.0]),
        lambda x: x.update(default_region_id="unknown"),
        lambda x: x["regions"][0].update(bounds=[-1.0, 20.0, 30.0, 40.0]),
        lambda x: x["regions"][0].update(bounds=[20.0, 20.0, -30.0, 40.0]),
        lambda x: x["regions"][0].update(bounds=[410.0, 20.0, 30.0, 40.0]),
        lambda x: x["regions"][0].update(bounds=[float("nan"), 20.0, 30.0, 40.0]),
        lambda x: x["regions"][0].update(references=["U999"]),
        lambda x: x["regions"][0].update(references=["J1"]),
        lambda x: x["regions"][0].update(references=["U1", "U1"]),
        lambda x: x["regions"][1].update(id="controller"),
        lambda x: x.update(regions=x["regions"] * 17),
    ],
)
def test_invalid_advertised_region_index_fails_closed(client, app, change):
    _project, run, _layout, _files = publish_regions(client, app, change=change)
    for suffix in ("", "/schematic", "/schematic/regions"):
        assert client.get(f"/runs/{run['id']}/previews" + suffix).status_code == 409


@pytest.mark.parametrize(
    "relative",
    [
        "preview/schematic/layout.json",
        "preview/schematic/sensor-control.svg",
        "electronics/sensor-control.kicad_sch",
    ],
)
def test_indexed_source_or_metadata_tamper_is_never_silently_downgraded(
    client, app, relative
):
    _project, run, _layout, files = publish_regions(client, app)
    path = files[relative]
    original = path.read_bytes()
    path.write_bytes(original[:-1] + b"X")
    assert client.get(f"/runs/{run['id']}/previews").status_code == 409
    assert (
        client.get(f"/runs/{run['id']}/previews/schematic/regions").status_code == 409
    )


def test_schematic_index_has_its_own_bounded_payload_limit(client, app):
    _project, run, _layout, _files = publish_regions(client, app, padding=128 * 1024)
    assert client.get(f"/runs/{run['id']}/previews").status_code == 409
    assert (
        client.get(f"/runs/{run['id']}/previews/schematic/regions").status_code == 409
    )


def test_regions_keep_the_original_project_version_after_later_brief_edits(client, app):
    project, run, _layout, _files = publish_regions(client, app)
    response = client.patch(
        f"/projects/{project['id']}",
        json={"version": 1, "title": "Later revision", "request": project["request"]},
    )
    assert response.status_code == 200 and response.json()["version"] == 2
    regions = client.get(f"/runs/{run['id']}/previews/schematic/regions").json()
    assert regions["project_version"] == 1
    assert regions["project_id"] == project["id"]
    assert regions["design_revision"] == run["design_revision"]
