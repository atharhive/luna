#!/usr/bin/env bash
# GPU extras for the Luna capture pipeline.
#
# Installs only what the four GPU stages need. The fixture path, the viewer and
# the audit run without any of this.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="${PYTHON:-python3}"

echo "== checking hardware"
if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "nvidia-smi not found. The capture pipeline needs an NVIDIA GPU."
  echo "The fixture pipeline and the browser engine do not."
  exit 1
fi
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader

echo "== python: $($PY -V)"
$PY -m pip install --upgrade pip wheel

echo "== torch (CUDA 12.4 build)"
$PY -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124

echo "== geometry and io"
$PY -m pip install open3d numpy opencv-python-headless

echo "== splat training"
$PY -m pip install gsplat

echo "== map-anything (Apache-2.0)"
mkdir -p "$ROOT/vendor"
if [ ! -d "$ROOT/vendor/map-anything" ]; then
  git clone --depth 1 https://github.com/facebookresearch/map-anything "$ROOT/vendor/map-anything"
fi
$PY -m pip install -e "$ROOT/vendor/map-anything"

echo "== gsplat reference trainer"
if [ ! -d "$ROOT/vendor/gsplat" ]; then
  git clone --depth 1 https://github.com/nerfstudio-project/gsplat "$ROOT/vendor/gsplat"
fi

echo "== ffmpeg"
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg missing: apt install ffmpeg (or brew install ffmpeg)"
fi

cat <<'EOF'

Models are gated behind a Hugging Face account and are not downloaded here:

  huggingface-cli login
  huggingface-cli download facebook/map-anything-apache

Then validate one room before trusting the pipeline:

  python scripts/run_stage.py mapanything --frames frames/*.jpg --out work/poses.json
  python scripts/run_stage.py gsplat      --frames-json work/poses.json --out work/scene.ply
  python scripts/run_stage.py tsdf        --poses work/poses.json --out work/collision.glb

The layout stage is the one that needs venue-specific tuning; see docs/PIPELINE.md.
EOF
