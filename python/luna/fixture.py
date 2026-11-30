"""Deterministic fixture twin.

This is not a capture. It is a procedurally authored 44 m2 studio used to
exercise the full viewer, the navmesh, the measurement tool and the audit
engine on a machine with no GPU. The manifest marks it ``synthetic: true`` and
the viewer renders that badge, so a fixture can never be mistaken for a scan.

Every dimension below is deliberate: the side door is 0.71 m, the cabinet
leaves a 0.78 m pinch, the storage platform is a 0.18 m step with a 12.8%
ramp, and the soffit drops headroom to 1.95 m. Those are the numbers the audit
engine has to find.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Any

from .geom import Box, Vec3, quad, wall_segments

STUDIO = (0.0, 0.0, 5.6, 6.0)
STORAGE = (5.6, 0.0, 9.0, 3.4)
ALCOVE = (5.6, 3.4, 9.0, 6.0)

WALL_T = 0.15
CEIL = 2.90
PLATFORM_Y = 0.18


@dataclass
class Surface:
    triangles: list[tuple[Vec3, Vec3, Vec3]]
    colour: Vec3
    density: float = 380.0
    scale: float = 0.048


@dataclass
class Fixture:
    structure: dict
    surfaces: list[Surface] = field(default_factory=list)
    collision: list[tuple[Vec3, Vec3, Vec3]] = field(default_factory=list)
    collision_colours: list[Vec3] = field(default_factory=list)

    def add(self, triangles, colour: Vec3, density: float = 380.0, scale: float = 0.048) -> None:
        self.surfaces.append(Surface(triangles, colour, density, scale))
        self.collision.extend(triangles)
        self.collision_colours.extend([colour] * len(triangles))


def _box_tris(cx: float, cy: float, cz: float, sx: float, sy: float, sz: float, yaw: float = 0.0):
    return Box(centre=(cx, cy, cz), half=(sx / 2, sy / 2, sz / 2), yaw=yaw).triangles()


def _wedge(x0: float, x1: float, z0: float, z1: float, y_low: float, y_high: float):
    """A ramp rising along +z from y_low at z0 to y_high at z1."""

    a = (x0, y_low, z0)
    b = (x1, y_low, z0)
    c = (x1, y_high, z1)
    d = (x0, y_high, z1)
    e = (x0, y_low, z1)
    f = (x1, y_low, z1)
    tris = []
    tris += quad(a, b, c, d)  # sloped top
    tris += quad(a, e, f, b)  # vertical back face
    tris += [(a, d, e)]  # left cheek
    tris += [(b, f, c)]  # right cheek
    return tris


def build(seed: int = 7) -> Fixture:
    rng = random.Random(seed)
    fx = Fixture(structure={})

    floor_c = (0.30, 0.31, 0.33)
    wall_c = (0.78, 0.79, 0.81)
    ceil_c = (0.88, 0.89, 0.90)
    platform_c = (0.44, 0.40, 0.36)

    # Floors and ceilings. Counter-clockwise seen from above, so the collision
    # mesh has outward normals: Recast classifies a triangle by its normal, and
    # a floor wound the wrong way becomes a ceiling.
    fx.add(quad((0, 0, 6), (9, 0, 6), (9, 0, 0), (0, 0, 0)), floor_c, density=520, scale=0.055)
    fx.add(quad((0, CEIL, 0), (9, CEIL, 0), (9, CEIL, 6), (0, CEIL, 6)), ceil_c, density=300, scale=0.06)
    # Raised storage platform.
    fx.add(
        quad((5.6, PLATFORM_Y, 3.4), (9, PLATFORM_Y, 3.4), (9, PLATFORM_Y, 0), (5.6, PLATFORM_Y, 0)),
        platform_c,
        density=520,
        scale=0.055,
    )
    # Platform edge riser.
    fx.add(quad((5.6, 0, 3.4), (9, 0, 3.4), (9, PLATFORM_Y, 3.4), (5.6, PLATFORM_Y, 3.4)), platform_c, density=600, scale=0.035)

    # Perimeter walls.
    walls = [
        dict(id="w-south", a=(0.0, 0.0), b=(9.0, 0.0), height=CEIL, thickness=WALL_T,
             openings=[dict(id="d-main", type="door", centre=2.0, width=0.92, height=2.10, sill=0.0)]),
        dict(id="w-east", a=(9.0, 0.0), b=(9.0, 6.0), height=CEIL, thickness=WALL_T, openings=[]),
        dict(id="w-north", a=(9.0, 6.0), b=(0.0, 6.0), height=CEIL, thickness=WALL_T, openings=[]),
        dict(id="w-west", a=(0.0, 6.0), b=(0.0, 0.0), height=CEIL, thickness=WALL_T, openings=[]),
        dict(id="w-partition", a=(5.6, 0.0), b=(5.6, 3.4), height=CEIL, thickness=WALL_T,
             openings=[dict(id="d-side", type="door", centre=2.4, width=0.71, height=2.05, sill=PLATFORM_Y)]),
    ]
    for w in walls:
        for box in wall_segments(w["a"], w["b"], w["height"], w["thickness"], openings=w["openings"]):
            fx.add(box.triangles(), wall_c, density=420, scale=0.05)

    # Low soffit over the storage room: 1.95 m clear. It spans only the west
    # half so the room stays reachable around its east end, which is exactly
    # the kind of thing a route planner has to discover on its own.
    fx.add(_box_tris(6.55, (1.95 + CEIL) / 2, 1.5, 1.70, CEIL - 1.95, 0.55), (0.58, 0.58, 0.60), density=420, scale=0.045)

    # Ramp up to the platform in the alcove: 0.18 rise over a 1.40 run (12.8%).
    fx.add(_wedge(6.2, 7.4, 4.80, 3.40, 0.0, PLATFORM_Y), (0.52, 0.47, 0.42), density=520, scale=0.045)

    objects: list[dict[str, Any]] = [
        dict(id="desk", label="Desk", category="furniture", centre=(2.10, 1.35), size=(1.60, 0.75, 0.75), colour=(0.50, 0.42, 0.34)),
        dict(id="chair-a", label="Task chair", category="furniture", centre=(2.10, 2.15), size=(0.52, 0.95, 0.52), colour=(0.30, 0.35, 0.41)),
        dict(id="chair-b", label="Guest chair", category="furniture", centre=(3.05, 1.55), size=(0.50, 0.92, 0.50), colour=(0.34, 0.39, 0.45)),
        dict(id="cabinet", label="Storage cabinet", category="furniture", centre=(4.47, 2.00), size=(0.55, 1.70, 1.50), colour=(0.44, 0.47, 0.50)),
        dict(id="cot", label="Camp cot", category="furniture", centre=(1.20, 4.90), size=(1.90, 0.55, 0.90), colour=(0.42, 0.48, 0.52)),
        dict(id="whiteboard", label="Whiteboard", category="equipment", centre=(2.80, 5.90), size=(1.80, 1.10, 0.06), colour=(0.86, 0.87, 0.88)),
        dict(id="printer", label="Printer", category="equipment", centre=(8.55, 0.55), size=(0.60, 0.75, 0.50), colour=(0.38, 0.39, 0.42)),
        dict(id="rack", label="Server rack", category="equipment", centre=(6.55, 0.62), size=(0.62, 1.40, 0.90), colour=(0.28, 0.30, 0.33)),
        dict(id="cooler", label="Water cooler", category="facility", centre=(8.60, 5.55), size=(0.40, 1.05, 0.40), colour=(0.80, 0.82, 0.84)),
        dict(id="extinguisher", label="Fire extinguisher", category="safety", centre=(0.32, 3.20), size=(0.24, 0.60, 0.24), colour=(0.62, 0.10, 0.10)),
        dict(id="plant", label="Planter", category="furniture", centre=(0.55, 0.55), size=(0.42, 0.70, 0.42), colour=(0.28, 0.50, 0.34)),
    ]

    object_json = []
    for o in objects:
        cx, cz = o["centre"]
        sx, sy, sz = o["size"]
        base = PLATFORM_Y if (cx > 5.6 and cz < 3.4) else 0.0
        fx.add(_box_tris(cx, base + sy / 2, cz, sx, sy, sz), o["colour"], density=460, scale=0.038)
        object_json.append(
            dict(
                id=o["id"], label=o["label"], category=o["category"],
                box=dict(centre=[cx, base + sy / 2, cz], size=[sx, sy, sz], yaw=0.0),
                footprint=[[cx - sx / 2, cz - sz / 2], [cx + sx / 2, cz - sz / 2], [cx + sx / 2, cz + sz / 2], [cx - sx / 2, cz + sz / 2]],
                base=base,
            )
        )

    # Wall graphics, so the splat pass has high-frequency detail to resolve.
    graphics = [
        dict(centre=(1.1, 1.65, 5.905), size=(0.9, 1.2, 0.03), colour=(0.09, 0.42, 0.40)),
        dict(centre=(4.2, 1.60, 5.905), size=(1.1, 0.75, 0.03), colour=(0.72, 0.45, 0.16)),
        dict(centre=(0.075, 1.55, 1.8), size=(0.03, 1.5, 0.9), colour=(0.16, 0.20, 0.42)),
    ]
    for g in graphics:
        fx.add(_box_tris(*g["centre"], *g["size"]), g["colour"], density=900, scale=0.022)

    structure = {
        "schema": "luna.structure/1",
        "units": "m",
        "bounds": {"min": [0.0, 0.0, 0.0], "max": [9.0, CEIL, 6.0]},
        "levels": [
            {"id": "L0", "name": "Studio floor", "elevation": 0.0},
            {"id": "L1", "name": "Storage platform", "elevation": PLATFORM_Y},
        ],
        "rooms": [
            {"id": "studio", "name": "Studio", "level": "L0", "ceiling": CEIL,
             "polygon": [[0.075, 0.075], [5.525, 0.075], [5.525, 3.4], [8.925, 3.4], [8.925, 5.925], [0.075, 5.925]]},
            {"id": "storage", "name": "Storage", "level": "L1", "ceiling": CEIL,
             "polygon": [[5.675, 0.075], [8.925, 0.075], [8.925, 3.325], [5.675, 3.325]]},
            {"id": "alcove", "name": "Alcove", "level": "L0", "ceiling": CEIL,
             "polygon": [[5.675, 3.4], [8.925, 3.4], [8.925, 5.925], [5.675, 5.925]]},
        ],
        "walls": walls,
        "objects": object_json,
        "steps": [
            {"id": "step-storage", "at": [5.6, PLATFORM_Y, 2.4], "rise": PLATFORM_Y, "width": 0.71,
             "from": "L0", "to": "L1", "note": "Threshold of the side door"},
            {"id": "step-platform", "at": [8.20, PLATFORM_Y, 3.4], "rise": PLATFORM_Y, "width": 0.90,
             "from": "L0", "to": "L1", "note": "Open edge of the raised platform, east of the ramp"},
        ],
        "ramps": [
            {"id": "ramp-alcove", "at": [6.8, 0.09, 4.10], "rise": PLATFORM_Y, "run": 1.40, "width": 1.20},
        ],
        "soffits": [
            {"id": "soffit-storage", "at": [6.55, 1.95, 1.5], "clearance": 1.95, "size": [1.70, CEIL - 1.95, 0.55]},
        ],
        "pois": [
            {"id": "p-entrance", "name": "Main entrance", "category": "access", "at": [2.0, 1.0, 0.35],
             "aliases": ["door", "entry", "exit"], "note": "0.92 m clear opening"},
            {"id": "p-desk", "name": "Workstation Alpha", "category": "work", "at": [2.10, 0.78, 1.35],
             "aliases": ["desk", "computer"], "note": "Built-in desk, 1.6 m"},
            {"id": "p-extinguisher", "name": "Fire extinguisher", "category": "safety", "at": [0.32, 0.32, 3.20],
             "aliases": ["extinguisher", "fire"], "note": "Wall mounted, 0.6 m"},
            {"id": "p-firstaid", "name": "First aid kit", "category": "safety", "at": [0.18, 1.45, 2.10],
             "aliases": ["first aid", "medical"], "note": "West wall"},
            {"id": "p-whiteboard", "name": "Planning board", "category": "work", "at": [2.80, 1.55, 5.82],
             "aliases": ["whiteboard", "board"], "note": "1.8 m magnetic board"},
            {"id": "p-cooler", "name": "Water cooler", "category": "facility", "at": [8.60, 0.55, 5.55],
             "aliases": ["water", "drinking"], "note": "Alcove"},
            {"id": "p-rack", "name": "Server rack", "category": "equipment", "at": [6.55, 0.70, 0.62],
             "aliases": ["server", "rack", "network"], "note": "Storage platform"},
            {"id": "p-printer", "name": "Printer", "category": "equipment", "at": [8.55, 0.38, 0.55],
             "aliases": ["print", "scanner"], "note": "Storage platform"},
            {"id": "p-storage", "name": "Storage room", "category": "room", "at": [7.60, 0.18, 2.20],
             "aliases": ["store", "back room"], "note": "Raised 0.18 m"},
            {"id": "p-alcove", "name": "Break alcove", "category": "room", "at": [7.20, 0.0, 4.80],
             "aliases": ["break", "lounge"], "note": "Open to the studio"},
        ],
        "provenance": {
            "kind": "fixture",
            "synthetic": True,
            "note": "Procedurally authored test twin. Not a capture, not a reconstruction.",
        },
    }

    fx.structure = structure
    return fx
