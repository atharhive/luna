# Pipeline

```
python -m luna.cli build --fixture --out packages/fixture-studio
python -m luna.cli build --video take.webm --out packages/venue-01
python -m luna.cli verify packages/venue-01
```

`--fixture` needs only the standard library. `--video` needs ffmpeg and an NVIDIA GPU.

## Stages

| Stage | Tool | Output | Gate |
| --- | --- | --- | --- |
| probe | ffprobe | resolution, duration, fps | video readable |
| keyframes | ffmpeg + blurdetect | 60 to 96 JPEGs | at least 1 frame survives |
| geometry | MapAnything | poses, metric depth, pointmaps | CUDA + model |
| splats | gsplat | `scene.ply` | CUDA |
| collision | Open3D TSDF | `collision.glb` | CUDA |
| structure | SpatialLM | `structure.json` | CUDA |
| manifest | stdlib | `manifest.json` | always |

Each stage writes its own timing into the manifest. The viewer reads those timings and shows them, so a slow pipeline is visible rather than described.

## GPU setup

```bash
bash scripts/install_gpu.sh
```

That script installs PyTorch, Open3D, gsplat, clones MapAnything at a pinned tag and prints the two model downloads that need a Hugging Face token. It does not download weights for you; that step needs your account.

Hardware target: one NVIDIA GPU with at least 16 GB for a room-scale scene at 40 to 80 keyframes. A 4090 completes the set in minutes; a 3060 will swap.

## Frame selection

`backends.extract_keyframes` samples at 2 fps, asks ffmpeg's `blurdetect` filter for a per-frame blur score, keeps the sharpest 60 to 96 frames and preserves their time order. The capture copilot uses a stricter on-device version of the same idea, so frames rejected there never reach here.

## Structure extraction

The audit needs walls, openings and object footprints, and splats cannot provide them. The reference wiring uses SpatialLM on the fused point cloud:

1. TSDF fusion produces a dense point cloud in the same metric frame as the splats.
2. SpatialLM predicts walls, doors, windows and oriented object boxes.
3. A small adapter converts its output into `luna.structure/1` (see `docs/ARCHITECTURE.md`).

The adapter is the least mature part of the pipeline and the thing to validate first on a real venue. If it underperforms, the fallback is a 20 minute manual pass in the viewer's structure editor, which is still inside the brief because the geometry is reconstructed, not modelled by hand.

## Scale

MapAnything predicts metric geometry, so the twin arrives in metres. Two checks are applied before the package claims a tolerance:

1. A known reference (a printed marker, or a measured door) is compared against the reconstruction.
2. The residual is written to `manifest.scale.confidence_m`.

If neither check runs, `confidence_m` is `null`, and the viewer refuses to print a tolerance on measurements.

## Packaging

`manifest.json` carries:

- `provenance` (capture or fixture, plus a human note),
- `scale` (metric flag, confidence, method),
- `assets` (path, byte size and sha256 for every file),
- `stages` (name, milliseconds),
- `stats` (rooms, walls, objects, places, splats, triangles).

`luna verify` recomputes every hash. The tests include a tampering case: append one byte to `structure.json` and verify must fail.

## Adding a backend

The pipeline is deliberately thin. A backend is three functions:

```python
def run_mapanything(frames, work) -> poses_path
def run_gsplat(frames, poses, work) -> ply_path
def run_tsdf(poses, work) -> glb_path
```

Swap MapAnything for VGGT, DA3 or pi3 by changing one module: they share the pose and depth contract. Swap gsplat for another trainer the same way.
