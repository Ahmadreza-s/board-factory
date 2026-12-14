"""FreeCADCmd adapter for the accepted top-side STM32 prototype enclosure.

No GUI, external macro or source-document command is executed. All primitives and
cut/fuse operations below are reviewed code driven by a bounded generated contract.
"""

import hashlib
import json
import math
import os
import sys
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


def board_preview(output, contract, board_shape, inset, board_z):
    """Use native PCB/package CAD tessellation with explicit courtyard fallbacks."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from assembly_preview import write_board_assembly

    def native_mesh(name, shape, origin, material, extras, offset=(0, 0, 0)):
        if not shape.isValid() or len(shape.Solids) != 1 or shape.Volume <= 0:
            raise ValueError("Invalid native board-preview solid: " + name)
        mesh = MeshPart.meshFromShape(
            Shape=shape, LinearDeflection=0.05, AngularDeflection=0.2, Relative=False
        )
        if not mesh.isSolid():
            raise ValueError("Native board-preview tessellation is not closed: " + name)
        points, triangles = mesh.Topology
        return {
            "name": name,
            "originMm": origin,
            "pointsMm": [
                [p.x - offset[0], p.y - offset[1], p.z - offset[2]] for p in points
            ],
            "triangles": [list(t) for t in triangles],
            "material": material,
            "extras": extras,
        }

    meshes = [
        native_mesh(
            "PCB",
            board_shape,
            [0, 0, 0],
            "board",
            {
                "reference": "PCB",
                "kind": "pcb",
                "nativeVolumeMm3": board_shape.Volume,
                "geometrySource": "Native KiCad board-only STEP, expanded only in Z to declared full board thickness",
                "sourcePcbSha256": contract["source_pcb_sha256"],
                "sourceBoardStepSha256": contract["source_board_step_sha256"],
            },
            (inset, inset, board_z),
        )
    ]
    top = contract["board"]["thickness_mm"]
    package_cache, alignment = {}, {}
    for component in contract["components"]:
        package = component.get("package_model")
        extras = {
            "reference": component["reference"],
            "kind": "package-model" if package else "component-envelope",
            "footprint": component["footprint"],
            "mpn": component["mpn"],
            "value": component["value"],
            "rotationDeg": component["rotation_deg"],
            "positionMm": component["position_mm"],
            "heightMm": component["preview_height_mm"],
            "heightSource": component["preview_height_source"],
            "clearanceEnvelopeHeightMm": component["height_mm"],
        }
        if package:
            model_path = (
                Path(os.environ["BOARD_FACTORY_PACKAGE_LIBRARY"]) / package["file"]
            )
            model_bytes = model_path.read_bytes()
            if (
                len(model_bytes) != package["bytes"]
                or hashlib.sha256(model_bytes).hexdigest() != package["sha256"]
            ):
                raise ValueError(
                    "Copied native package model differs from its pinned source: "
                    + component["reference"]
                )
            if package["sha256"] not in package_cache:
                package_cache[package["sha256"]] = Part.read(str(model_path))
            native = package_cache[package["sha256"]].copy()
            if not native.isValid() or not native.Solids:
                raise ValueError(
                    "Pinned native package contains no valid solid: "
                    + component["reference"]
                )
            native.rotate(
                App.Vector(0, 0, 0), App.Vector(0, 0, 1), -component["rotation_deg"]
            )
            native.translate(App.Vector(*component["position_mm"]))
            solids = list(native.Solids)
            body = native.BoundBox
            x0, y0, x1, y1 = component["bounds_mm"]
            if (
                body.XMin < x0 - 0.02
                or body.YMin < y0 - 0.02
                or body.XMax > x1 + 0.02
                or body.YMax > y1 + 0.02
                or body.ZMin < -3.5
                or body.ZMax > top + component["height_mm"]
            ):
                raise ValueError(
                    "Native package frame escapes the controlled courtyard/fit envelope: "
                    + component["reference"]
                )
            pad_distances = []
            for pad in component["pad_centers_mm"]:
                x, y = pad["point_mm"]
                target = App.Vector(
                    x, y, top - 0.5 if component["connector"] else top + 0.05
                )
                if component["connector"]:
                    if not native.isInside(target, 1e-5, True):
                        raise ValueError(
                            "Native header contact does not align with controlled pad "
                            + component["reference"]
                            + "."
                            + pad["number"]
                        )
                    distance = 0.0
                else:
                    distance = native.distToShape(Part.Vertex(target))[0]
                    if distance > 0.65:
                        raise ValueError(
                            "Native SMD package does not align with controlled pad "
                            + component["reference"]
                            + "."
                            + pad["number"]
                        )
                pad_distances.append({"pin": pad["number"], "distance_mm": distance})
            if not any(pad["pin"] == "1" for pad in pad_distances):
                raise ValueError("Native generic package has no checked pad-1 frame")
            extras.update(
                {
                    "sourceModelPath": package["path"],
                    "sourceModelSha256": package["sha256"],
                    "sourceModelScope": "generic-kicad-package",
                    "geometrySource": "Pinned official KiCad generic package STEP solids; body/metal display palette is generic, not manufacturer-qualified",
                    "packageModelHeightMm": body.ZLength,
                    "packageLocalBoundsMm": [
                        [
                            body.XMin - component["position_mm"][0],
                            body.YMin - component["position_mm"][1],
                            body.ZMin - top,
                        ],
                        [
                            body.XMax - component["position_mm"][0],
                            body.YMax - component["position_mm"][1],
                            body.ZMax - top,
                        ],
                    ],
                }
            )
            complete = native_mesh(
                component["reference"],
                native,
                component["position_mm"],
                component["preview_material"],
                {},
            )
            # KiCad STEP packages may be one fused solid. Assign a declared
            # generic display palette to native triangles, without changing
            # geometry or claiming that BRep solid identities are material IDs.
            groups = {
                component["preview_material"]: [],
                "gold" if component["connector"] else "metal": [],
            }
            angle = math.radians(component["rotation_deg"])
            footprint = component["footprint"].split(":")[-1]
            for triangle in complete["triangles"]:
                centre = [
                    sum(complete["pointsMm"][i][axis] for i in triangle) / 3
                    - component["position_mm"][axis]
                    for axis in range(3)
                ]
                x = math.cos(angle) * centre[0] - math.sin(angle) * centre[1]
                y = math.sin(angle) * centre[0] + math.cos(angle) * centre[1]
                if component["connector"]:
                    contact = centre[2] < -0.001 or centre[2] > 2.541
                elif footprint.startswith("LQFP-"):
                    contact = abs(x) > 3.501 or abs(y) > 3.501
                elif footprint == "SOT-23":
                    contact = abs(x) > 0.701
                else:
                    contact = abs(x) > 0.651
                material = (
                    ("gold" if component["connector"] else "metal")
                    if contact
                    else component["preview_material"]
                )
                groups[material].append(triangle)
            primitives = [
                {
                    **complete,
                    "triangles": triangles,
                    "material": material,
                    "closed": False,
                }
                for material, triangles in groups.items()
                if triangles
            ]
            extras["materialSource"] = (
                "Generic semantic body/contact display regions on unchanged native triangles; not manufacturer material/color data"
            )
            meshes.append(
                {
                    "name": component["reference"],
                    "originMm": component["position_mm"],
                    "primitives": primitives,
                    "extras": extras,
                }
            )
            alignment[component["reference"]] = {
                "source_model_sha256": package["sha256"],
                "native_solids": len(solids),
                "pad1_frame_checked": True,
                "pad_checks": pad_distances,
                "bounds_mm": [
                    [body.XMin, body.YMin, body.ZMin],
                    [body.XMax, body.YMax, body.ZMax],
                ],
            }
        else:
            polygon = [
                App.Vector(x, y, top) for x, y in component["courtyard_polygon_mm"]
            ]
            shape = Part.Face(Part.makePolygon([*polygon, polygon[0]])).extrude(
                App.Vector(0, 0, component["preview_height_mm"])
            )
            extras["geometrySource"] = (
                "Controlled courtyard polygon extruded as a declared preview envelope; no supplier model is available"
            )
            meshes.append(
                native_mesh(
                    component["reference"],
                    shape,
                    component["position_mm"],
                    component["preview_material"],
                    extras,
                )
            )
    report = write_board_assembly(output / "board-assembly.glb", contract, meshes)
    report["package_alignment"] = alignment
    report["native_tessellation"] = {
        "engine": "FreeCAD MeshPart",
        "linear_deflection_mm": 0.05,
        "angular_deflection_radians": 0.2,
        "closed_solids": len(meshes),
    }
    (output / "board-assembly.verification.json").write_text(
        json.dumps(report, indent=2) + "\n"
    )
    return report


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
    preview = board_preview(output, contract, board_shape, inset, board_z)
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
        "board_assembly_preview": preview,
        "export_readback": imports,
        "limitations": contract["limitations"],
        "engineering_approved": False,
        "physical_testing": "pending",
    }
    (output / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print("BOARD_FACTORY_PILOT_MECHANICS_COMPLETE")


build()
