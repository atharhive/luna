"""Pipeline tests. Standard library only, so they run on the target laptop."""

from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from luna import fixture  # noqa: E402
from luna.cli import build_fixture, verify  # noqa: E402
from luna.geom import wall_segments  # noqa: E402
from luna.glb import write_glb  # noqa: E402
from luna.manifest import read_manifest  # noqa: E402
from luna.splat import SplatCloud  # noqa: E402


class FixtureTests(unittest.TestCase):
    def setUp(self):
        self.twin = fixture.build()

    def test_the_planted_violations_are_present(self):
        structure = self.twin.structure
        doors = [o for w in structure["walls"] for o in w.get("openings", [])]
        widths = sorted(d["width"] for d in doors)
        self.assertEqual(widths, [0.71, 0.92])
        self.assertEqual(len(structure["steps"]), 2)
        self.assertEqual(structure["ramps"][0]["rise"] / structure["ramps"][0]["run"], 0.18 / 1.4)
        self.assertEqual(structure["soffits"][0]["clearance"], 1.95)

    def test_geometry_coverage_matches_the_room(self):
        self.assertGreater(len(self.twin.collision), 200)
        xs = [t[0][0] for t in self.twin.collision]
        # walls are centred on the boundary, so the mesh extends half a wall
        # thickness past 0 and 9
        self.assertLessEqual(min(xs), -0.07)
        self.assertGreaterEqual(max(xs), 9.0)

    def test_splat_cloud_samples_every_surface(self):
        cloud = SplatCloud()
        import random

        rng = random.Random(1)
        for surface in self.twin.surfaces:
            cloud.sample_surface(surface.triangles, surface.colour, 60, surface.scale, rng)
        self.assertGreater(cloud.count, 5000)
        self.assertEqual(len(cloud.rotations), cloud.count * 4)


class WallTests(unittest.TestCase):
    def test_door_splits_a_wall_into_panels_and_a_lintel(self):
        boxes = wall_segments((0, 0), (4, 0), 2.8, 0.15, openings=[{"centre": 2.0, "width": 0.9, "height": 2.1, "sill": 0}])
        self.assertEqual(len(boxes), 3)
        panels = sorted(round(b.half[0] * 2, 3) for b in boxes if b.half[1] * 2 > 2.5)
        self.assertEqual(panels, [1.55, 1.55])
        lintel = [b for b in boxes if b.half[1] * 2 < 1.0][0]
        self.assertAlmostEqual(lintel.half[1] * 2, 0.7)
        self.assertAlmostEqual(lintel.half[0] * 2, 0.9)


class WriterTests(unittest.TestCase):
    def test_glb_header_and_accessors(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "m.glb")
            info = write_glb(path, [((0, 0, 0), (1, 0, 0), (0, 0, 1))])
            self.assertEqual(info["triangles"], 1)
            with open(path, "rb") as fh:
                data = fh.read()
            magic, version, length = struct.unpack("<4sII", data[:12])
            self.assertEqual(magic, b"glTF")
            self.assertEqual(version, 2)
            self.assertEqual(length, len(data))
            json_len, chunk_type = struct.unpack("<II", data[12:20])
            self.assertEqual(chunk_type, 0x4E4F534A)
            gltf = json.loads(data[20 : 20 + json_len])
            self.assertEqual(gltf["meshes"][0]["primitives"][0]["mode"], 4)

    def test_ply_record_size(self):
        cloud = SplatCloud()
        cloud.add((1.0, 2.0, 3.0), (0.5, 0.5, 0.5), 0.05)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "s.ply")
            n = cloud.write_ply(path)
            self.assertEqual(n, 1)
            with open(path, "rb") as fh:
                data = fh.read()
        header_end = data.find(b"end_header\n") + len(b"end_header\n")
        self.assertEqual(len(data) - header_end, 68)


class PackageTests(unittest.TestCase):
    def test_build_and_verify(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "pkg")
            build_fixture(out, density=0.05)
            manifest = read_manifest(out)
            self.assertTrue(manifest["provenance"]["synthetic"])
            self.assertEqual(manifest["units"], "m")
            self.assertEqual(manifest["scale"]["confidence_m"], 0.0)
            self.assertIn("splats", manifest["assets"])
            self.assertEqual(verify(out), 0)

    def test_tampering_is_caught(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "pkg")
            build_fixture(out, density=0.05)
            target = os.path.join(out, "structure.json")
            with open(target, "a", encoding="utf-8") as fh:
                fh.write(" ")
            self.assertEqual(verify(out), 1)


if __name__ == "__main__":
    unittest.main()
