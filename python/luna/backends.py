"""Capture side of the pipeline.

The GPU stages (feed-forward geometry, splat training, TSDF fusion) are
implemented against published, permissively licensed models and are installed
by ``scripts/install_gpu.sh``. They are intentionally hard-gated: if CUDA or a
dependency is missing the pipeline stops with a precise message instead of
emitting a plausible-looking twin. A twin that cannot be reproduced is worse
than no twin.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from dataclasses import dataclass


class StageError(RuntimeError):
    """A pipeline stage cannot run here. Never silently degrade."""


@dataclass
class VideoInfo:
    width: int
    height: int
    duration: float
    fps: float
    frames: int


def _ffmpeg(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise StageError(
            f"{name} is not installed. Install ffmpeg (apt install ffmpeg / brew install ffmpeg) "
            "or pass --frames with a directory of pre-extracted JPEGs."
        )
    return path


def probe(video: str) -> VideoInfo:
    ffprobe = _ffmpeg("ffprobe")
    out = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height,r_frame_rate,nb_frames,duration", "-of", "json", video],
        capture_output=True, text=True, check=True,
    ).stdout
    stream = json.loads(out)["streams"][0]
    num, den = stream.get("r_frame_rate", "30/1").split("/")
    fps = float(num) / float(den or 1)
    return VideoInfo(
        width=int(stream["width"]),
        height=int(stream["height"]),
        duration=float(stream.get("duration") or 0.0),
        fps=fps,
        frames=int(stream.get("nb_frames") or 0),
    )


def blur_scores(video: str) -> list[tuple[int, float]]:
    """Per-frame blur estimate from ffmpeg's blurdetect filter.

    Higher values mean blurrier. Returns ``(frame_index, blur)`` pairs.
    """

    ffmpeg = _ffmpeg("ffmpeg")
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-i", video, "-vf",
         "blurdetect=block_width=32:block_height=32,metadata=print:file=-",
         "-f", "null", "-"],
        capture_output=True, text=True,
    )
    scores: list[tuple[int, float]] = []
    frame = -1
    for line in proc.stdout.splitlines():
        line = line.strip()
        if line.startswith("frame:"):
            try:
                frame = int(line.split("frame:")[1].split()[0].strip())
            except (IndexError, ValueError):
                frame = frame + 1
        elif "lavfi.blur=" in line and frame >= 0:
            try:
                scores.append((frame, float(line.split("lavfi.blur=")[1])))
            except ValueError:
                pass
    return scores


def extract_keyframes(video: str, out_dir: str, fps: float = 2.0, limit: int = 96) -> list[str]:
    """Sample frames, drop blurred ones, keep a time-spread subset."""

    ffmpeg = _ffmpeg("ffmpeg")
    os.makedirs(out_dir, exist_ok=True)
    raw = os.path.join(out_dir, "raw")
    os.makedirs(raw, exist_ok=True)
    subprocess.run(
        [ffmpeg, "-v", "error", "-y", "-i", video,
         "-vf", f"fps={fps},scale='min(1600,iw)':-2", "-q:v", "3",
         os.path.join(raw, "%05d.jpg")],
        check=True,
    )
    files = sorted(os.listdir(raw))
    if not files:
        raise StageError("No frames extracted. Check the video is decodable and not empty.")

    scores = dict(blur_scores(video))
    # blurdetect indexes decoded frames; sampled frames land every 1/fps seconds
    info = probe(video)
    stride = max(1, int(round(info.fps / fps)))
    ranked = []
    for i, name in enumerate(files):
        src_index = i * stride
        blur = scores.get(src_index, 0.0)
        ranked.append((blur, i, name))

    ranked.sort(key=lambda r: r[0])
    keep = sorted(ranked[: min(limit, len(ranked))], key=lambda r: r[1])
    kept: list[str] = []
    for _, _, name in keep:
        dst = os.path.join(out_dir, name)
        shutil.move(os.path.join(raw, name), dst)
        kept.append(dst)
    shutil.rmtree(raw, ignore_errors=True)
    return kept


def require_python_module(module: str, hint: str) -> None:
    import importlib.util

    if importlib.util.find_spec(module) is None:
        raise StageError(f"Missing '{module}'. {hint}")


def require_cuda() -> None:
    require_python_module("torch", "Install the GPU extras: bash scripts/install_gpu.sh")
    import torch

    if not torch.cuda.is_available():
        raise StageError(
            "CUDA is not available. The geometry and splat stages need an NVIDIA GPU "
            "(>= 16 GB for a room-scale scene). Rent one or run on a workstation."
        )


def _stage_runner() -> str:
    return os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "scripts", "run_stage.py"))


def run_mapanything(frames: list[str], work: str) -> str:
    """Feed-forward poses + metric depth + pointmaps. Writes poses.json."""

    require_cuda()
    require_python_module(
        "mapanything",
        "pip install -e vendor/map-anything (Apache-2.0) or run scripts/install_gpu.sh",
    )
    out = os.path.join(work, "poses.json")
    subprocess.run(["python3", _stage_runner(), "mapanything", "--frames", *frames, "--out", out], check=True)
    return out


def run_gsplat(frames: list[str], poses: str, work: str, iterations: int = 9000) -> str:
    require_cuda()
    out = os.path.join(work, "scene.ply")
    subprocess.run(
        ["python3", _stage_runner(), "gsplat", "--frames-json", poses, "--out", out,
         "--iterations", str(iterations)],
        check=True,
    )
    return out


def run_tsdf(poses: str, work: str) -> str:
    require_cuda()
    require_python_module("open3d", "pip install open3d")
    out = os.path.join(work, "collision.glb")
    subprocess.run(["python3", _stage_runner(), "tsdf", "--poses", poses, "--out", out], check=True)
    return out


def run_layout(poses: str, work: str) -> str:
    """Structure extraction: walls, doors, windows, object boxes.

    Uses SpatialLM (NeurIPS 2025, Manycore) on the fused point cloud. The
    audit engine needs this semantic layer; splats alone cannot answer
    "how wide is this door".
    """

    require_cuda()
    require_python_module(
        "spatiallm",
        "Install the layout extras: bash scripts/install_gpu.sh spatiallm",
    )
    out = os.path.join(work, "structure.json")
    subprocess.run(["python3", _stage_runner(), "layout", "--poses", poses, "--out", out], check=True)
    return out
