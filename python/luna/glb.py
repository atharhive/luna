"""Write a single-mesh binary glTF (GLB) from triangles and vertex colours.

Deliberately dependency free: the pipeline has to run on a clean laptop with
no Node toolchain, and the viewer only needs one indexed triangle mesh.
"""

from __future__ import annotations

import json
import struct
from typing import Sequence

from .geom import triangle_normal

Vec3 = tuple[float, float, float]


def _pad(data: bytes, alignment: int = 4) -> bytes:
    remainder = len(data) % alignment
    if remainder == 0:
        return data
    return data + b"\x00" * (alignment - remainder)


def write_glb(
    path: str,
    triangles: Sequence[tuple[Vec3, Vec3, Vec3]],
    colours: Sequence[Vec3] | None = None,
    name: str = "luna-collision",
) -> dict:
    """Emit an indexed GLB. Returns a small summary dict for the manifest."""

    positions: list[float] = []
    normals: list[float] = []
    tints: list[float] = []
    indices: list[int] = []

    for i, tri in enumerate(triangles):
        n = triangle_normal(tri)
        colour = colours[i] if colours is not None else (0.74, 0.78, 0.82)
        for v in tri:
            positions.extend(v)
            normals.extend(n)
            tints.extend(colour)
        base = len(indices)
        indices.extend((base, base + 1, base + 2))

    pos_bytes = struct.pack("<%df" % len(positions), *positions)
    nrm_bytes = struct.pack("<%df" % len(normals), *normals)
    col_bytes = struct.pack("<%df" % len(tints), *tints)
    idx_bytes = struct.pack("<%dI" % len(indices), *indices)

    blob = b""
    views: list[dict] = []
    for raw, target in ((pos_bytes, 34962), (nrm_bytes, 34962), (col_bytes, 34962), (idx_bytes, 34963)):
        offset = len(blob)
        blob += _pad(raw)
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target})

    xs = positions[0::3]
    ys = positions[1::3]
    zs = positions[2::3]
    gltf = {
        "asset": {"version": "2.0", "generator": "luna-pipeline"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": name}],
        "meshes": [
            {
                "name": name,
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2},
                        "indices": 3,
                        "material": 0,
                        "mode": 4,
                    }
                ],
            }
        ],
        "materials": [
            {
                "name": "twin-shell",
                "doubleSided": True,
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.92,
                },
            }
        ],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": views,
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": len(positions) // 3,
                "type": "VEC3",
                "min": [min(xs), min(ys), min(zs)],
                "max": [max(xs), max(ys), max(zs)],
            },
            {"bufferView": 1, "componentType": 5126, "count": len(normals) // 3, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": len(tints) // 3, "type": "VEC3"},
            {"bufferView": 3, "componentType": 5125, "count": len(indices), "type": "SCALAR"},
        ],
    }

    json_text = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    # glTF pads the JSON chunk with spaces and the BIN chunk with zeros.
    json_bytes = json_text + b" " * ((4 - len(json_text) % 4) % 4)
    bin_bytes = _pad(blob)

    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, total))
        fh.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        fh.write(json_bytes)
        fh.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        fh.write(bin_bytes)

    return {
        "triangles": len(triangles),
        "vertices": len(positions) // 3,
        "bytes": total,
    }
