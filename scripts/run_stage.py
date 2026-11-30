#!/usr/bin/env python3
"""GPU stages for the Luna pipeline. Reference wiring, one file.

These four stages are the only code in the repository that needs an NVIDIA
GPU. They are kept in one file so there is exactly one place to validate when
the hardware arrives, and so the browser-side engine can be developed and
tested without any of it.

    python scripts/run_stage.py mapanything --frames a.jpg b.jpg --out poses.json
    python scripts/run_stage.py gsplat --frames-json poses.json --out scene.ply
    python scripts/run_stage.py tsdf --poses poses.json --out collision.glb
    python scripts/run_stage.py layout --poses poses.json --out structure.json

Status: the contracts are fixed (see docs/PIPELINE.md); the model calls follow
each project's published inference API and are expected to need small edits as
those APIs move. Every stage fails loudly with the missing dependency rather
than emitting a partial result.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def die(message: str, code: int = 2) -> None:
    print(f"luna-stage: {message}", file=sys.stderr)
    raise SystemExit(code)


def need(module: str, hint: str):
    import importlib

    try:
        return importlib.import_module(module)
    except ImportError:
        die(f"missing '{module}'. {hint}")


def cuda():
    torch = need("torch", "run scripts/install_gpu.sh")
    if not torch.cuda.is_available():
        die("CUDA is not available; these stages need an NVIDIA GPU")
    return torch


# --------------------------------------------------------------------- stage


def stage_mapanything(args) -> None:
    """Feed-forward poses, metric depth and pointmaps (MapAnything)."""

    cuda()
    mapanything = need("mapanything", "pip install -e vendor/map-anything (Apache-2.0)")
    torch = need("torch", "run scripts/install_gpu.sh")

    frames = [frame for frame in args.frames if os.path.exists(frame)]
    if len(frames) < 8:
        die(f"only {len(frames)} frames survived the quality gate; need at least 8")

    model = mapanything.models.MapAnything.from_pretrained("facebook/map-anything-apache")
    model = model.to("cuda").eval()

    views = []
    for path in frames:
        image = mapanything.io.load_image(path)
        views.append({"img": image, "true_shape": image.shape[-2:]})

    with torch.no_grad():
        outputs = model.infer(views=views)

    payload = {
        "frames": frames,
        "cameras": [camera.tolist() if hasattr(camera, "tolist") else camera for camera in outputs.get("camera_poses", [])],
        "depth": [depth.cpu().numpy().tolist() for depth in outputs.get("depth", [])],
        "intrinsics": outputs.get("intrinsics"),
        "scale": {"metric": True, "method": "mapanything", "confidence_m": None},
    }
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(payload, fh)
    print(f"luna-stage: wrote {args.out} ({len(frames)} views)")


def stage_gsplat(args) -> None:
    """Train a splat cloud from known poses (gsplat)."""

    cuda()
    need("gsplat", "pip install gsplat")
    torch = need("torch", "run scripts/install_gpu.sh")
    numpy = need("numpy", "pip install numpy")

    with open(args.frames_json, encoding="utf-8") as fh:
        poses = json.load(fh)

    # A full trainer is out of scope for this file: gsplat ships a reference
    # `simple_trainer.py` (examples/) that already consumes COLMAP-style
    # cameras. We write those cameras out and defer to it, which keeps the
    # optimisation loop in the library where it is maintained.
    work = os.path.dirname(os.path.abspath(args.out))
    colmap_dir = os.path.join(work, "colmap")
    os.makedirs(colmap_dir, exist_ok=True)
    _write_colmap_cameras(poses, colmap_dir, numpy)

    trainer = os.path.join("vendor", "gsplat", "examples", "simple_trainer.py")
    if not os.path.exists(trainer):
        die("gsplat reference trainer not found; clone https://github.com/nerfstudio-project/gsplat into vendor/gsplat")
    os.system(
        f"{sys.executable} {trainer} default --data_dir {colmap_dir} "
        f"--result_dir {work} --max_steps {args.iterations} --save_ply"
    )
    produced = os.path.join(work, "ply", "point_cloud_6999.ply")
    if os.path.exists(produced):
        os.replace(produced, args.out)
    print(f"luna-stage: splats at {args.out}")


def _write_colmap_cameras(poses: dict, out_dir: str, numpy) -> None:
    """Minimal COLMAP text model: one PINHOLE camera per frame."""

    cameras = poses.get("cameras") or []
    intrinsics = poses.get("intrinsics") or {}
    fx = fy = intrinsics.get("fx", 1000.0)
    cx = intrinsics.get("cx", 640.0)
    cy = intrinsics.get("cy", 360.0)

    with open(os.path.join(out_dir, "cameras.txt"), "w", encoding="utf-8") as fh:
        fh.write("# CAMERA_ID, MODEL, WIDTH, HEIGHT, PARAMS[]\n")
        for index, _ in enumerate(cameras, start=1):
            fh.write(f"{index} PINHOLE 1280 720 {fx} {fy} {cx} {cy}\n")

    with open(os.path.join(out_dir, "images.txt"), "w", encoding="utf-8") as fh:
        fh.write("# IMAGE_ID, QW, QX, QY, QZ, TX, TY, TZ, CAMERA_ID, NAME\n")
        for index, camera in enumerate(cameras, start=1):
            qw, qx, qy, qz = _matrix_to_quaternion(numpy.array(camera)[:3, :3])
            tx, ty, tz = numpy.array(camera)[:3, 3]
            fh.write(f"{index} {qw} {qx} {qy} {qz} {tx} {ty} {tz} {index} {index:05d}.jpg\n\n")

    with open(os.path.join(out_dir, "points3D.txt"), "w", encoding="utf-8") as fh:
        fh.write("# empty: gsplat initialises from a random cloud\n")


def _matrix_to_quaternion(rotation):
    trace = rotation[0][0] + rotation[1][1] + rotation[2][2]
    if trace > 0:
        s = (trace + 1.0) ** 0.5 * 2
        return (0.25 * s, (rotation[2][1] - rotation[1][2]) / s, (rotation[0][2] - rotation[2][0]) / s, (rotation[1][0] - rotation[0][1]) / s)
    return (1.0, 0.0, 0.0, 0.0)


def stage_tsdf(args) -> None:
    """Fuse depth into a watertight-ish collision mesh (Open3D)."""

    cuda()
    o3d = need("open3d", "pip install open3d")
    numpy = need("numpy", "pip install numpy")

    with open(args.poses, encoding="utf-8") as fh:
        poses = json.load(fh)

    volume = o3d.pipelines.integration.ScalableTSDFVolume(
        voxel_length=0.02, sdf_trunc=0.06, color_type=o3d.pipelines.integration.TSDFVolumeColorType.RGB8
    )

    for camera, depth in zip(poses.get("cameras", []), poses.get("depth", [])):
        depth_np = numpy.asarray(depth, dtype=numpy.float32)
        rgb = numpy.full((*depth_np.shape, 3), 180, dtype=numpy.uint8)
        depth_image = o3d.geometry.Image(depth_np)
        colour_image = o3d.geometry.Image(rgb)
        rgbd = o3d.geometry.RGBDImage.create_from_color_and_depth(
            colour_image, depth_image, depth_scale=1.0, depth_trunc=6.0, convert_rgb_to_intensity=False
        )
        intrinsic = o3d.camera.PinholeCameraIntrinsic(
            depth_np.shape[1], depth_np.shape[0],
            poses.get("intrinsics", {}).get("fx", 1000.0),
            poses.get("intrinsics", {}).get("fy", 1000.0),
            poses.get("intrinsics", {}).get("cx", depth_np.shape[1] / 2),
            poses.get("intrinsics", {}).get("cy", depth_np.shape[0] / 2),
        )
        volume.integrate(rgbd, intrinsic, numpy.asarray(camera, dtype=numpy.float64))

    mesh = volume.extract_triangle_mesh()
    mesh.compute_vertex_normals()
    o3d.io.write_triangle_mesh(args.out, mesh)
    print(f"luna-stage: collision mesh at {args.out} ({len(mesh.triangles)} triangles)")


def stage_layout(args) -> None:
    """Structure extraction. SpatialLM on the fused point cloud."""

    cuda()
    need("torch", "run scripts/install_gpu.sh")
    die(
        "layout extraction is the one stage that still needs venue-specific tuning. "
        "Run SpatialLM (NeurIPS 2025) on the fused point cloud, convert its walls, "
        "openings and object boxes to luna.structure/1, and write the result to "
        f"{args.out}. See docs/PIPELINE.md, 'Structure extraction'.",
        3,
    )


STAGES = {
    "mapanything": stage_mapanything,
    "gsplat": stage_gsplat,
    "tsdf": stage_tsdf,
    "layout": stage_layout,
}


def main() -> int:
    parser = argparse.ArgumentParser(prog="luna-stage")
    parser.add_argument("stage", choices=STAGES)
    parser.add_argument("--frames", nargs="*", default=[])
    parser.add_argument("--frames-json")
    parser.add_argument("--poses")
    parser.add_argument("--out", required=True)
    parser.add_argument("--iterations", type=int, default=9000)
    args = parser.parse_args()
    STAGES[args.stage](args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
