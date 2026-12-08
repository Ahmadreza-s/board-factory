"""Read reference design data without relying on GUI Python bindings."""

import json
import math
import re
from pathlib import Path


def parse_sexpr(text):
    stack = []
    root = None
    for token in re.finditer(r'"(?:\\.|[^"\\])*"|[()]|[^\s()]+', text):
        value = token.group()
        if value == "(":
            node = []
            if stack:
                stack[-1].append(node)
            else:
                if root is not None:
                    raise ValueError("Multiple S-expression roots")
                root = node
            stack.append(node)
        elif value == ")":
            if not stack:
                raise ValueError("Unbalanced S-expression")
            stack.pop()
        else:
            if not stack:
                raise ValueError("Atom outside S-expression")
            if value.startswith('"'):
                value = json.loads(value)
            stack[-1].append(value)
    if stack or root is None:
        raise ValueError("Incomplete S-expression")
    return root


def children(node, name):
    return [
        child
        for child in node[1:]
        if isinstance(child, list) and child and child[0] == name
    ]


def child(node, name, default=None):
    return next(iter(children(node, name)), default)


def property_value(node, name):
    for item in children(node, "property"):
        if item[1] == name:
            return item[2]
    for item in children(node, "fp_text"):
        if item[1].lower() == name.lower():
            return item[2]
    return None


def board_info(path: Path):
    board = parse_sexpr(path.read_text())
    coordinates = []
    for item in board[1:]:
        if not isinstance(item, list) or not item or not item[0].startswith("gr_"):
            continue
        if child(item, "layer", [None, None])[1] != "Edge.Cuts":
            continue
        if item[0] not in ["gr_line", "gr_rect", "gr_arc"]:
            raise ValueError("Unsupported reference outline primitive")
        for field in ["start", "end"]:
            point = child(item, field)
            if point:
                coordinates.append([float(point[1]), float(point[2])])
        if item[0] == "gr_arc":
            points = [
                [float(v) for v in child(item, field)[1:3]]
                for field in ["start", "mid", "end"]
            ]
            (ax, ay), (bx, by), (cx, cy) = points
            denominator = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
            if abs(denominator) < 1e-12:
                raise ValueError("Degenerate outline arc")
            aa, bb, cc = ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy
            ox = (aa * (by - cy) + bb * (cy - ay) + cc * (ay - by)) / denominator
            oy = (aa * (cx - bx) + bb * (ax - cx) + cc * (bx - ax)) / denominator
            radius = math.hypot(ax - ox, ay - oy)
            angles = [math.atan2(y - oy, x - ox) % math.tau for x, y in points]
            start, mid, end = angles
            ccw = (mid - start) % math.tau <= (end - start) % math.tau
            for angle in [0, math.pi / 2, math.pi, 3 * math.pi / 2]:
                inside = (
                    (angle - start) % math.tau <= (end - start) % math.tau
                    if ccw
                    else (start - angle) % math.tau <= (start - end) % math.tau
                )
                if inside:
                    coordinates.append(
                        [ox + radius * math.cos(angle), oy + radius * math.sin(angle)]
                    )
    if not coordinates:
        raise ValueError("No supported board outline")
    low = [min(point[i] for point in coordinates) for i in [0, 1]]
    high = [max(point[i] for point in coordinates) for i in [0, 1]]
    parts = []
    holes = []
    for footprint in children(board, "footprint") + children(board, "module"):
        position = child(footprint, "at")
        pads = []
        for pad in children(footprint, "pad"):
            net = child(pad, "net", [None, "0", ""])
            # KiCad 10 stores net names directly; older files use (net number name).
            pads.append({"pin": pad[1], "net": net[-1] if len(net) > 1 else ""})
        part = {
            "reference": property_value(footprint, "Reference"),
            "value": property_value(footprint, "Value"),
            "footprint": footprint[1],
            "x_mm": float(position[1]),
            "y_mm": float(position[2]),
            "pads": pads,
        }
        parts.append(part)
        if "MountingHole" in footprint[1]:
            drill = child(child(footprint, "pad"), "drill")
            if not drill or len(drill) != 2:
                raise ValueError("Unsupported mounting hole shape")
            holes.append(
                {
                    "reference": part["reference"],
                    "x_mm": part["x_mm"] - low[0],
                    "y_mm": high[1] - part["y_mm"],
                    "diameter_mm": float(drill[1]),
                }
            )
    return {
        "units": "mm",
        "source_origin": "KiCad top view, X right and Y down",
        "mechanical_origin": "board lower left, X right and Y up",
        "bounds_mm": {"min": low, "max": high},
        "width_mm": round(high[0] - low[0], 6),
        "height_mm": round(high[1] - low[1], 6),
        "thickness_mm": float(child(child(board, "general"), "thickness")[1]),
        "fabrication_origin_mm": [
            float(value)
            for value in child(
                child(board, "setup"), "aux_axis_origin", [None, "0", "0"]
            )[1:3]
        ],
        "copper_layers": [
            item[1]
            for item in child(board, "layers")[1:]
            if isinstance(item, list) and item[1].endswith(".Cu")
        ],
        "mounting_holes": holes,
        "parts": parts,
        "tracks": len(children(board, "segment")),
        "vias": len(children(board, "via")),
    }


def prepare_library_tables(folder: Path, executable: str):
    """Resolve stock libraries explicitly while preserving project-local libraries."""
    share = Path(executable).parent.parent / "SharedSupport"
    if not (share / "symbols").is_dir() or not (share / "footprints").is_dir():
        raise ValueError(
            "Pinned KiCad standard libraries are missing from the application bundle"
        )
    symbol_names = set()
    for path in folder.glob("*.kicad_sch"):
        symbol_names.update(
            value.split(":", 1)[0]
            for value in re.findall(r'\(lib_id\s+"([^\"]+)"', path.read_text())
        )
    footprint_names = {
        part["footprint"].split(":", 1)[0]
        for part in board_info(next(folder.glob("*.kicad_pcb")))["parts"]
    }
    dependencies = {}
    for table, tag, names, variable, subdirectory, extension in [
        (
            "sym-lib-table",
            "sym_lib_table",
            symbol_names,
            "KICAD10_SYMBOL_DIR",
            "symbols",
            ".kicad_sym",
        ),
        (
            "fp-lib-table",
            "fp_lib_table",
            footprint_names,
            "KICAD10_FOOTPRINT_DIR",
            "footprints",
            ".pretty",
        ),
    ]:
        path = folder / table
        existing = {}
        if path.is_file():
            for entry in children(parse_sexpr(path.read_text()), "lib"):
                fields = {
                    item[0]: item[1]
                    for item in entry[1:]
                    if isinstance(item, list) and len(item) > 1
                }
                existing[fields["name"]] = fields
        for name in sorted(names):
            if name in existing:
                continue
            asset = share / subdirectory / (name + extension)
            if not asset.exists():
                raise ValueError(f"Missing pinned KiCad library: {name}")
            existing[name] = {
                "name": name,
                "type": "KiCad",
                "uri": "${" + variable + "}/" + name + extension,
                "options": "",
                "descr": "KiCad 10 standard library",
            }
        lines = ["(" + tag, "  (version 7)"]
        for fields in existing.values():
            lines.append(
                "  (lib "
                + "".join(
                    "(" + key + " " + json.dumps(fields.get(key, "")) + ")"
                    for key in ["name", "type", "uri", "options", "descr"]
                )
                + ")"
            )
        path.write_text("\n".join(lines) + "\n)\n")
        dependencies[table] = sorted(existing)
    return dependencies
