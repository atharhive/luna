"""Package manifest: provenance, checksums, units and stage timings.

Every number the viewer shows to a judge is read from this file, so the
manifest is also the honesty contract: if ``provenance.synthetic`` is true the
UI renders a synthetic badge, and if ``scale.confidence_m`` is null the UI
refuses to print a measurement tolerance.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from typing import Any


def sha256_file(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def asset(path: str, root: str, **extra: Any) -> dict:
    rel = os.path.relpath(path, root).replace(os.sep, "/")
    return {
        "path": rel,
        "bytes": os.path.getsize(path),
        "sha256": sha256_file(path),
        **extra,
    }


def write_manifest(root: str, manifest: dict) -> str:
    manifest.setdefault("schema", "luna.package/1")
    manifest.setdefault("created", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    path = os.path.join(root, "manifest.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, sort_keys=False)
        fh.write("\n")
    return path


def read_manifest(root: str) -> dict:
    with open(os.path.join(root, "manifest.json"), encoding="utf-8") as fh:
        return json.load(fh)
