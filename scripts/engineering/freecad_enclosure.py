"""Executed by FreeCADCmd, using only application and Part modules."""

import json
import os
from pathlib import Path

import FreeCAD as App
import Mesh
import Part

geometry = json.loads(Path(os.environ["BOARD_FACTORY_GEOMETRY"]).read_text())
contract = json.loads(Path(os.environ["BOARD_FACTORY_REFERENCE"]).read_text())
output = Path(os.environ["BOARD_FACTORY_MECHANICAL_OUT"])
output.mkdir(parents=True, exist_ok=True)
spec = contract["mechanical"]
doc = App.newDocument("BoardFactoryReference")
board_shape = Part.read(os.environ["BOARD_FACTORY_BOARD_STEP"])
original = board_shape.BoundBox
width, depth = geometry["width_mm"], geometry["height_mm"]
if abs(original.XLength - width) > 0.1 or abs(original.YLength - depth) > 0.1:
    raise ValueError("KiCad STEP dimensions differ from the native PCB outline")
inset = spec["wall_mm"] + spec["board_clearance_mm"]
floor = spec["floor_mm"]
board_z = floor + spec["standoff_mm"]
board_shape.translate(
    App.Vector(inset - original.XMin, inset - original.YMin, board_z - original.ZMin)
)
outer_width, outer_depth = width + 2 * inset, depth + 2 * inset
height = (
    board_z
    + geometry["thickness_mm"]
    + spec["component_height_assumption_mm"]
    + spec["lid_clearance_mm"]
)
outer = Part.makeBox(outer_width, outer_depth, height)
wall = spec["wall_mm"]
inner = Part.makeBox(
    outer_width - 2 * wall,
    outer_depth - 2 * wall,
    height,
    App.Vector(wall, wall, floor),
)
tray = outer.cut(inner)
for hole in geometry["mounting_holes"]:
    x, y = inset + hole["x_mm"], inset + hole["y_mm"]
    if not wall < x < outer_width - wall or not wall < y < outer_depth - wall:
        raise ValueError("Mounting hole outside enclosure cavity")
    post = Part.makeCylinder(
        hole["diameter_mm"] / 2 + 1.2, spec["standoff_mm"], App.Vector(x, y, floor)
    )
    tray = tray.fuse(post)
    bore = Part.makeCylinder(
        spec["mount_pilot_diameter_mm"] / 2, board_z + 0.1, App.Vector(x, y, 0)
    )
    tray = tray.cut(bore)
tray = tray.removeSplitter()
lid = Part.makeBox(outer_width, outer_depth, spec["lid_mm"])
for hole in geometry["mounting_holes"]:
    lid = lid.cut(
        Part.makeCylinder(
            hole["diameter_mm"] / 2,
            spec["lid_mm"] + 0.2,
            App.Vector(inset + hole["x_mm"], inset + hole["y_mm"], -0.1),
        )
    )
overlap = tray.common(board_shape).Volume
if overlap > 0.001:
    raise ValueError(f"Board interferes with tray: {overlap} mm^3")
for name, shape in [("Board", board_shape), ("Tray", tray), ("Lid", lid)]:
    if not shape.isValid() or not shape.Solids:
        raise ValueError(f"Invalid mechanical solid: {name}")
    obj = doc.addObject("Part::Feature", name)
    obj.Shape = shape
    Part.export([obj], str(output / (name.lower() + ".step")))
    # Mesh.export uses the headless tessellation path, without FreeCADGui.
    Mesh.export([obj], str(output / (name.lower() + ".stl")))
    if name == "Lid":
        # Native document shows the assembled lid; separate exports remain at print origin.
        obj.Placement.Base = App.Vector(0, 0, height)
doc.recompute()
doc.saveAs(str(output / "enclosure.FCStd"))
report = {
    "status": "passed",
    "freecad_version": ".".join(App.Version()[:3]),
    "board_width_mm": width,
    "board_depth_mm": depth,
    "outer_dimensions_mm": [outer_width, outer_depth, height],
    "mounting_holes": len(geometry["mounting_holes"]),
    "board_tray_interference_mm3": overlap,
    "component_height_assumption_mm": spec["component_height_assumption_mm"],
    "limitations": [
        "Fit study only",
        "Generated solids use reference.json parameters; regeneration is required for parameter changes",
        "Connector cutouts not designed",
        "Component heights are an explicit envelope assumption",
        "Fastener fit and as-built dimensions not measured",
    ],
}
(output / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
App.closeDocument(doc.Name)
print("BOARD_FACTORY_MECHANICS_COMPLETE")
