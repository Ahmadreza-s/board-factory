"""FreeCADCmd adapter for the accepted top-side STM32 prototype enclosure.

No GUI, external macro or source-document command is executed. All primitives and
cut/fuse operations below are reviewed code driven by a bounded generated contract.
"""

import json
import os
from pathlib import Path

import FreeCAD as App
import Mesh
import MeshPart
import Part


def near(actual, expected, tolerance=0.001):
    if abs(actual - expected) > tolerance:
        raise ValueError(f"Mechanical readback mismatch: {actual} vs {expected}")


def bbox(shape):
    box = shape.BoundBox
    return [box.XLength, box.YLength, box.ZLength]


def build():
    output = Path(os.environ["BOARD_FACTORY_MECHANICAL_OUT"])
    contract = json.loads(
        Path(os.environ["BOARD_FACTORY_MECHANICAL_CONTRACT"]).read_text()
    )
    parameters, board = contract["parameters"], contract["board"]
    width, depth = board["width_mm"], board["height_mm"]
    wall, floor = parameters["wall_mm"], parameters["floor_mm"]
    inset = wall + parameters["xy_clearance_mm"]
    board_z = floor + parameters["standoff_mm"]
    height = (
        board_z
        + board["thickness_mm"]
        + parameters["component_height_mm"]
        + parameters["lid_clearance_mm"]
    )
    outer_width, outer_depth = width + 2 * inset, depth + 2 * inset
    if (
        min(wall, floor, parameters["standoff_mm"], parameters["lid_mm"]) <= 0
        or parameters["standoff_mm"] < 4.5
    ):
        raise ValueError("Invalid enclosure wall/floor/bottom-pin clearance")
    doc = App.newDocument("BoardFactoryPilot")
    dimensions = doc.addObject("App::FeaturePython", "Dimensions")
    for key, value in {
        "BoardWidth": width,
        "BoardDepth": depth,
        "BoardThickness": board["thickness_mm"],
        "Wall": wall,
        "Floor": floor,
        "XYClearance": parameters["xy_clearance_mm"],
        "StandoffHeight": parameters["standoff_mm"],
        "ComponentHeight": parameters["component_height_mm"],
        "LidClearance": parameters["lid_clearance_mm"],
        "LidThickness": parameters["lid_mm"],
        "OuterWidth": outer_width,
        "OuterDepth": outer_depth,
        "BaseHeight": height,
        "BoardBaseZ": board_z,
        "BoardInset": inset,
    }.items():
        dimensions.addProperty("App::PropertyLength", key, "Accepted geometry")
        setattr(dimensions, key, value)
    dimensions.addProperty("App::PropertyString", "DesignRevision", "Provenance")
    dimensions.DesignRevision = contract["design_revision"]
    dimensions.addProperty("App::PropertyString", "ContractSHA256", "Provenance")
    dimensions.ContractSHA256 = contract["contract_hash"]
    dimensions.setExpression("BoardInset", "Wall + XYClearance")
    dimensions.setExpression("OuterWidth", "BoardWidth + 2 * BoardInset")
    dimensions.setExpression("OuterDepth", "BoardDepth + 2 * BoardInset")
    dimensions.setExpression("BoardBaseZ", "Floor + StandoffHeight")
    dimensions.setExpression(
        "BaseHeight", "BoardBaseZ + BoardThickness + ComponentHeight + LidClearance"
    )

    def box(name, dx, dy, dz, x=0, y=0, z=0):
        obj = doc.addObject("Part::Box", name)
        obj.Length, obj.Width, obj.Height = dx, dy, dz
        obj.Placement.Base = App.Vector(x, y, z)
        return obj

    def cylinder(name, radius, length, x, y, z):
        obj = doc.addObject("Part::Cylinder", name)
        obj.Radius, obj.Height = radius, length
        obj.Placement.Base = App.Vector(x, y, z)
        return obj

    def boolean(kind, name, first, second):
        obj = doc.addObject("Part::" + kind, name)
        obj.Base, obj.Tool = first, second
        return obj

    outer = box("OuterBase", outer_width, outer_depth, height)
    for prop, expression in (
        ("Length", "Dimensions.OuterWidth"),
        ("Width", "Dimensions.OuterDepth"),
        ("Height", "Dimensions.BaseHeight"),
    ):
        outer.setExpression(prop, expression)
    cavity = box(
        "InnerCavity",
        outer_width - 2 * wall,
        outer_depth - 2 * wall,
        height,
        wall,
        wall,
        floor,
    )
    for prop, expression in (
        ("Length", "Dimensions.OuterWidth - 2 * Dimensions.Wall"),
        ("Width", "Dimensions.OuterDepth - 2 * Dimensions.Wall"),
        ("Height", "Dimensions.BaseHeight"),
        ("Placement.Base.x", "Dimensions.Wall"),
        ("Placement.Base.y", "Dimensions.Wall"),
        ("Placement.Base.z", "Dimensions.Floor"),
    ):
        cavity.setExpression(prop, expression)
    tray = boolean("Cut", "HollowTray", outer, cavity)
    mounts = []
    for index, hole in enumerate(board["mounting_holes"]):
        x, y = inset + hole["x_mm"], inset + hole["y_mm"]
        post = cylinder(
            f"PCBPost{index}",
            parameters["standoff_radius_mm"],
            parameters["standoff_mm"],
            x,
            y,
            floor,
        )
        post.setExpression("Height", "Dimensions.StandoffHeight")
        post.setExpression("Placement.Base.z", "Dimensions.Floor")
        tray = boolean("Fuse", f"TrayWithPost{index}", tray, post)
        bore = cylinder(
            f"PCBPilot{index}",
            parameters["mount_pilot_diameter_mm"] / 2,
            floor + parameters["standoff_mm"] + 0.2,
            x,
            y,
            -0.1,
        )
        tray = boolean("Cut", f"TrayBored{index}", tray, bore)
        mounts.append((x, y, hole["diameter_mm"]))
    boss_radius = parameters["lid_boss_radius_mm"]
    boss_points = [
        (boss_radius, boss_radius),
        (outer_width - boss_radius, boss_radius),
        (boss_radius, outer_depth - boss_radius),
        (outer_width - boss_radius, outer_depth - boss_radius),
    ]
    for index, (x, y) in enumerate(boss_points):
        boss = cylinder(f"LidBoss{index}", boss_radius, height, x, y, 0)
        boss.setExpression("Height", "Dimensions.BaseHeight")
        tray = boolean("Fuse", f"TrayBossed{index}", tray, boss)
        pilot = cylinder(
            f"LidPilot{index}",
            parameters["lid_bore_diameter_mm"] / 2,
            9,
            x,
            y,
            height - 8,
        )
        pilot.setExpression("Placement.Base.z", "Dimensions.BaseHeight - 8 mm")
        tray = boolean("Cut", f"TrayPiloted{index}", tray, pilot)
    tray.Label = "Tray — accepted prototype"
    lid = box("LidBlank", outer_width, outer_depth, parameters["lid_mm"])
    lid.setExpression("Length", "Dimensions.OuterWidth")
    lid.setExpression("Width", "Dimensions.OuterDepth")
    lid.setExpression("Height", "Dimensions.LidThickness")
    for index, (x, y) in enumerate(boss_points):
        bore = cylinder(
            f"LidClearance{index}",
            parameters["lid_clearance_hole_diameter_mm"] / 2,
            parameters["lid_mm"] + 0.2,
            x,
            y,
            -0.1,
        )
        lid = boolean("Cut", f"LidDrilled{index}", lid, bore)
    components, accesses = [], []
    for index, component in enumerate(contract["components"]):
        x0, y0, x1, y1 = component["bounds_mm"]
        obj = box(
            "Envelope" + component["reference"],
            x1 - x0,
            y1 - y0,
            component["height_mm"],
            inset + x0,
            inset + y0,
            board_z + board["thickness_mm"],
        )
        obj.Label = component["reference"] + " courtyard / assumed height envelope"
        components.append(obj)
        if component["connector"]:
            margin = parameters["connector_access_margin_mm"]
            opening = box(
                f"HeaderOpening{index}",
                x1 - x0 + 2 * margin,
                y1 - y0 + 2 * margin,
                parameters["lid_mm"] + 0.2,
                inset + x0 - margin,
                inset + y0 - margin,
                -0.1,
            )
            lid = boolean("Cut", f"LidOpened{index}", lid, opening)
            accesses.append(
                {
                    "reference": component["reference"],
                    "bounds_mm": [
                        inset + x0 - margin,
                        inset + y0 - margin,
                        inset + x1 + margin,
                        inset + y1 + margin,
                    ],
                }
            )
    lid.Label = "Lid — vertical header access"
    board_shape = Part.read(str(output / "native-board.step"))
    original = board_shape.BoundBox
    source_body_thickness = original.ZLength
    for actual, expected in zip(bbox(board_shape)[:2], (width, depth)):
        near(actual, expected, 0.02)
    # KiCad's board-only STEP is the dielectric body (1.51 mm for the default
    # 1.6 mm two-layer board), excluding the outer copper/mask skin. Preserve
    # actual XY holes/outline and expand only Z to the declared full board
    # thickness for a conservative envelope. Retain the native source STEP.
    if (
        not board["thickness_mm"] - 0.2
        <= source_body_thickness
        <= board["thickness_mm"] + 0.02
    ):
        raise ValueError(
            "Native STEP dielectric body disagrees with PCB thickness envelope"
        )
    board_shape.translate(App.Vector(0, 0, -original.ZMin))
    scale = App.Matrix()
    scale.A33 = board["thickness_mm"] / source_body_thickness
    board_shape = board_shape.transformGeometry(scale)
    board_shape.translate(
        App.Vector(inset - original.XMin, inset - original.YMin, board_z)
    )
    pcb = doc.addObject("Part::Feature", "Board")
    pcb.Shape = board_shape
    doc.recompute()
    for x, y, diameter in mounts:
        if board_shape.isInside(
            App.Vector(x, y, board_z + board["thickness_mm"] / 2), 1e-5, True
        ):
            raise ValueError("Native KiCad STEP lost or moved a mounting hole")
        for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1)):
            radial = diameter / 2 + 0.1
            if not board_shape.isInside(
                App.Vector(
                    x + dx * radial,
                    y + dy * radial,
                    board_z + board["thickness_mm"] / 2,
                ),
                1e-5,
                True,
            ):
                raise ValueError(
                    "Native KiCad STEP mounting bore exceeds the accepted diameter"
                )
        if tray.Shape.isInside(
            App.Vector(x, y, floor + parameters["standoff_mm"] / 2), 1e-5, True
        ):
            raise ValueError("FreeCAD standoff pilot is blocked")
    lid_assembly = doc.addObject("Part::Feature", "AssembledLid")
    lid_assembly.Shape = lid.Shape.copy()
    lid_assembly.Placement.Base = App.Vector(0, 0, height)
    doc.recompute()
    board_tray = board_shape.common(tray.Shape).Volume
    component_tray = sum(item.Shape.common(tray.Shape).Volume for item in components)
    component_lid = sum(
        item.Shape.common(lid_assembly.Shape).Volume for item in components
    )
    tray_lid = tray.Shape.common(lid_assembly.Shape).Volume
    access_overlap = 0.0
    for access in accesses:
        x0, y0, x1, y1 = access["bounds_mm"]
        prism = Part.makeBox(
            x1 - x0,
            y1 - y0,
            parameters["lid_mm"] + 0.2,
            App.Vector(x0, y0, height - 0.1),
        )
        access_overlap += prism.common(lid_assembly.Shape).Volume
    collisions = [board_tray, component_tray, component_lid, tray_lid, access_overlap]
    if any(v > 0.001 for v in collisions):
        raise ValueError(
            "Enclosure/board/component/header access interference: " + str(collisions)
        )
    doc.recompute()
    imports = {}
    for name, obj in (("tray", tray), ("lid", lid), ("board", pcb)):
        shape = obj.Shape
        if not shape.isValid() or len(shape.Solids) != 1 or shape.Volume <= 0:
            raise ValueError("Invalid or disconnected mechanical solid: " + name)
        Part.export([obj], str(output / (name + ".step")))
        mesh = MeshPart.meshFromShape(
            Shape=shape, LinearDeflection=0.05, AngularDeflection=0.2, Relative=False
        )
        mesh.write(str(output / (name + ".stl")))
        step = Part.read(str(output / (name + ".step")))
        reread_mesh = Mesh.Mesh(str(output / (name + ".stl")))
        if not step.isValid() or len(step.Solids) != 1 or not reread_mesh.isSolid():
            raise ValueError("Exported STEP/STL is not a valid closed solid: " + name)
        near(step.Volume, shape.Volume, max(0.001, shape.Volume * 1e-4))
        near(abs(reread_mesh.Volume), shape.Volume, shape.Volume * 0.01)
        for actual, expected in zip(bbox(step), bbox(shape)):
            near(actual, expected)
        for actual, expected in zip(bbox(reread_mesh), bbox(shape)):
            near(actual, expected)
        imports[name] = {
            "step_valid": True,
            "step_solids": len(step.Solids),
            "stl_closed": True,
            "volume_mm3": shape.Volume,
            "stl_volume_mm3": abs(reread_mesh.Volume),
            "bounds_mm": bbox(step),
            "stl_facets": reread_mesh.CountFacets,
            "step_volume_relative_error": abs(step.Volume / shape.Volume - 1),
            "step_volume_relative_tolerance": 1e-4,
            "stl_volume_relative_tolerance": 0.01,
        }
    Part.export([pcb, tray, lid_assembly], str(output / "assembly.step"))
    Part.export(components, str(output / "component-envelopes.step"))
    assembly_import = Part.read(str(output / "assembly.step"))
    envelopes_import = Part.read(str(output / "component-envelopes.step"))
    if not assembly_import.isValid() or len(assembly_import.Solids) != 3:
        raise ValueError("Assembly STEP lost a native part")
    if not envelopes_import.isValid() or len(envelopes_import.Solids) != len(
        components
    ):
        raise ValueError("Component-envelope STEP lost a declared part")
    for actual, expected in zip(
        bbox(assembly_import), (outer_width, outer_depth, height + parameters["lid_mm"])
    ):
        near(actual, expected)
    doc.saveAs(str(output / "parametric-source.FCStd"))
    final_names = (tray.Name, lid.Name, "Board", "AssembledLid")
    assembly_shapes = {
        "Tray": tray.Shape.copy(),
        "Board": pcb.Shape.copy(),
        "Lid": lid_assembly.Shape.copy(),
    }
    name = doc.Name
    App.closeDocument(name)
    opened = App.openDocument(str(output / "parametric-source.FCStd"))
    if opened.getObject("Dimensions").ContractSHA256 != contract["contract_hash"]:
        raise ValueError("Native FreeCAD provenance did not survive save/readback")
    for name in final_names:
        obj = opened.getObject(name)
        if obj is None or not obj.Shape.isValid() or obj.Shape.Volume <= 0:
            raise ValueError("Native FreeCAD solid did not survive save/readback")
    App.closeDocument(opened.Name)
    assembly_doc = App.newDocument("BoardFactoryPrototypeAssembly")
    for name, shape in assembly_shapes.items():
        obj = assembly_doc.addObject("Part::Feature", name)
        obj.Shape = shape
        obj.addProperty("App::PropertyString", "DesignRevision", "Provenance")
        obj.DesignRevision = contract["design_revision"]
        obj.addProperty("App::PropertyString", "ContractSHA256", "Provenance")
        obj.ContractSHA256 = contract["contract_hash"]
    assembly_doc.recompute()
    assembly_doc.saveAs(str(output / "enclosure.FCStd"))
    App.closeDocument(assembly_doc.Name)
    opened = App.openDocument(str(output / "enclosure.FCStd"))
    for name, expected_shape in assembly_shapes.items():
        obj = opened.getObject(name)
        if (
            obj is None
            or not obj.Shape.isValid()
            or obj.ContractSHA256 != contract["contract_hash"]
        ):
            raise ValueError("Assembly native solid/provenance failed save/readback")
        near(obj.Shape.Volume, expected_shape.Volume, 0.001)
    App.closeDocument(opened.Name)
    report = {
        "status": "passed",
        "critical_conflicts": 0,
        "design_revision": contract["design_revision"],
        "contract_hash": contract["contract_hash"],
        "source_pcb_sha256": contract["source_pcb_sha256"],
        "freecad_version": ".".join(App.Version()[:3]),
        "outer_dimensions_mm": [
            outer_width,
            outer_depth,
            height + parameters["lid_mm"],
        ],
        "board_dimensions_mm": [width, depth, board["thickness_mm"]],
        "native_step_dielectric_body_thickness_mm": source_body_thickness,
        "board_envelope_method": "Native KiCad board-only STEP XY/holes, expanded only in Z to shared full PCB thickness; source dielectric STEP retained",
        "board_origin_in_enclosure_mm": [inset, inset, board_z],
        "mounting_holes_checked": len(mounts),
        "component_envelopes_checked": len(components),
        "header_access_openings_checked": len(accesses),
        "connector_openings": accesses,
        "board_tray_interference_mm3": board_tray,
        "component_tray_interference_mm3": component_tray,
        "component_lid_interference_mm3": component_lid,
        "tray_lid_interference_mm3": tray_lid,
        "header_access_interference_mm3": access_overlap,
        "bottom_pin_clearance_mm": parameters["standoff_mm"] - 3.5,
        "lid_component_clearance_mm": parameters["lid_clearance_mm"],
        "native_save_readback": "passed",
        "assembly_step_solids": len(assembly_import.Solids),
        "component_envelope_step_solids": len(envelopes_import.Solids),
        "export_readback": imports,
        "limitations": contract["limitations"],
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    (output / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print("BOARD_FACTORY_PILOT_MECHANICS_COMPLETE")


build()
