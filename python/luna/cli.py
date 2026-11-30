"""Command line entry point.

    python -m luna.cli build --fixture --out packages/fixture-studio
    python -m luna.cli build --video room.mp4 --out packages/venue
    python -m luna.cli verify packages/fixture-studio

The fixture route needs nothing but the standard library, so the viewer,
navmesh, measurement and audit can be developed and tested on any laptop.
The capture route is the same pipeline with the GPU stages switched on.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

from . import backends, fixture
from .glb import write_glb
from .manifest import asset, read_manifest, sha256_file, write_manifest
from .splat import SplatCloud


def _stage(name: str, timings: list[dict], started: float) -> None:
    ms = int((time.perf_counter() - started) * 1000)
    timings.append({"stage": name, "ms": ms})
    print(f"  [{ms:>6} ms] {name}")


def build_fixture(out: str, density: float = 1.0, seed: int = 7) -> dict:
    started = time.perf_counter()
    timings: list[dict] = []
    os.makedirs(out, exist_ok=True)

    t0 = time.perf_counter()
    twin = fixture.build(seed=seed)
    _stage("author-fixture", timings, t0)

    t0 = time.perf_counter()
    structure_path = os.path.join(out, "structure.json")
    with open(structure_path, "w", encoding="utf-8") as fh:
        json.dump(twin.structure, fh, indent=2)
        fh.write("\n")
    _stage("write-structure", timings, t0)

    t0 = time.perf_counter()
    mesh_path = os.path.join(out, "collision.glb")
    mesh_info = write_glb(mesh_path, twin.collision, twin.collision_colours, name="fixture-studio")
    _stage("bake-collision-mesh", timings, t0)

    t0 = time.perf_counter()
    cloud = SplatCloud()
    import random

    rng = random.Random(seed)
    for surface in twin.surfaces:
        cloud.sample_surface(surface.triangles, surface.colour, surface.density * density, surface.scale, rng)
    splat_path = os.path.join(out, "scene.ply")
    count = cloud.write_ply(splat_path)
    _stage(f"rasterise-splats ({count:,})", timings, t0)

    manifest = {
        "id": "fixture-studio",
        "name": "Luna Fixture Studio",
        "units": "m",
        "up": "Y",
        "bounds": twin.structure["bounds"],
        "provenance": twin.structure["provenance"],
        "scale": {
            "metric": True,
            "confidence_m": 0.0,
            "method": "authored",
            "note": "Fixture geometry is exact by construction. A captured twin reports a measured tolerance here.",
        },
        "assets": {
            "structure": asset(structure_path, out),
            "mesh": asset(mesh_path, out, **mesh_info),
            "splats": asset(splat_path, out, count=count, format="ply-3dgs"),
        },
        "stages": timings,
        "pipeline": {"name": "luna-pipeline", "version": "1.0.0", "backend": "fixture"},
        "stats": {
            "rooms": len(twin.structure["rooms"]),
            "walls": len(twin.structure["walls"]),
            "objects": len(twin.structure["objects"]),
            "pois": len(twin.structure["pois"]),
            "splats": count,
            "triangles": mesh_info["triangles"],
        },
        "build_ms": int((time.perf_counter() - started) * 1000),
    }
    path = write_manifest(out, manifest)
    print(f"\n  package: {path}")
    print(f"  splats : {count:,}  triangles: {mesh_info['triangles']:,}")
    return manifest


def build_capture(video: str, out: str, work: str | None = None) -> dict:
    timings: list[dict] = []
    os.makedirs(out, exist_ok=True)
    work = work or os.path.join(out, ".work")
    os.makedirs(work, exist_ok=True)

    t0 = time.perf_counter()
    info = backends.probe(video)
    _stage(f"probe ({info.width}x{info.height} {info.duration:.1f}s)", timings, t0)

    t0 = time.perf_counter()
    frames = backends.extract_keyframes(video, os.path.join(work, "frames"))
    _stage(f"keyframes ({len(frames)})", timings, t0)

    t0 = time.perf_counter()
    poses = backends.run_mapanything(frames, work)
    _stage("geometry (mapanything)", timings, t0)

    t0 = time.perf_counter()
    splats = backends.run_gsplat(frames, poses, work)
    _stage("splats (gsplat)", timings, t0)

    t0 = time.perf_counter()
    mesh = backends.run_tsdf(poses, work)
    _stage("collision mesh (tsdf)", timings, t0)

    t0 = time.perf_counter()
    structure_path = backends.run_layout(poses, work)
    _stage("structure (spatiallm)", timings, t0)

    for src, name in ((splats, "scene.ply"), (mesh, "collision.glb"), (structure_path, "structure.json")):
        target = os.path.join(out, name)
        if os.path.abspath(src) != os.path.abspath(target):
            os.replace(src, target)

    with open(os.path.join(out, "structure.json"), encoding="utf-8") as fh:
        structure = json.load(fh)

    # Scale confidence is measured during reconstruction; until the calibration
    # stage reports a number the package refuses to claim one.
    manifest = {
        "id": os.path.basename(os.path.abspath(out)),
        "name": os.path.basename(os.path.abspath(out)).replace("-", " ").title(),
        "units": "m",
        "up": "Y",
        "bounds": structure.get("bounds", {}),
        "provenance": structure.get("provenance", {"kind": "capture", "synthetic": False}),
        "scale": structure.get("scale", {"metric": True, "confidence_m": None}),
        "assets": {
            "structure": asset(os.path.join(out, "structure.json"), out),
            "mesh": asset(os.path.join(out, "collision.glb"), out),
            "splats": asset(os.path.join(out, "scene.ply"), out, format="ply-3dgs"),
        },
        "stages": timings,
        "pipeline": {"name": "luna-pipeline", "version": "1.0.0", "backend": "mapanything+gsplat+tsdf"},
        "stats": {
            "rooms": len(structure.get("rooms", [])),
            "walls": len(structure.get("walls", [])),
            "objects": len(structure.get("objects", [])),
            "pois": len(structure.get("pois", [])),
        },
    }
    write_manifest(out, manifest)
    print(f"\n  package: {os.path.join(out, 'manifest.json')}")
    return manifest


def verify(package: str) -> int:
    manifest = read_manifest(package)
    failures = 0
    for name, info in manifest["assets"].items():
        path = os.path.join(package, info["path"])
        if not os.path.exists(path):
            print(f"  MISSING {name}: {info['path']}")
            failures += 1
            continue
        digest = sha256_file(path)
        if digest != info["sha256"]:
            print(f"  CORRUPT {name}: {info['path']}")
            failures += 1
        else:
            print(f"  ok      {name}: {info['path']} ({info['bytes']:,} bytes)")
    if failures:
        print(f"\n  {failures} asset(s) failed verification")
        return 1
    print("\n  all assets verified")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="luna", description="Luna twin pipeline")
    sub = parser.add_subparsers(dest="command", required=True)

    build = sub.add_parser("build", help="build a twin package")
    build.add_argument("--fixture", action="store_true", help="author the deterministic fixture twin")
    build.add_argument("--video", help="capture to reconstruct")
    build.add_argument("--out", required=True, help="output package directory")
    build.add_argument("--density", type=float, default=1.0, help="splat density multiplier")
    build.add_argument("--seed", type=int, default=7)
    build.add_argument("--work", help="scratch directory for capture stages")

    ver = sub.add_parser("verify", help="verify package checksums")
    ver.add_argument("package")

    args = parser.parse_args(argv)

    if args.command == "build":
        print(f"Luna pipeline -> {args.out}")
        if args.fixture:
            build_fixture(args.out, density=args.density, seed=args.seed)
            return 0
        if args.video:
            try:
                build_capture(args.video, args.out, work=args.work)
            except backends.StageError as exc:
                print(f"\n  blocked: {exc}", file=sys.stderr)
                return 2
            return 0
        parser.error("pass --fixture or --video")

    if args.command == "verify":
        return verify(args.package)

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
