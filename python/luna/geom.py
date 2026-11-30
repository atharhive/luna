"""Minimal vector and box geometry helpers.

All lengths are metres, all angles radians. Y is up, matching the
right-handed three.js frame used by the viewer.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Sequence

Vec3 = tuple[float, float, float]


def add(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mul(a: Vec3, s: float) -> Vec3:
    return (a[0] * s, a[1] * s, a[2] * s)


def dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def length(a: Vec3) -> float:
    return math.sqrt(dot(a, a))


def normalize(a: Vec3) -> Vec3:
    n = length(a)
    if n == 0.0:
        return (0.0, 0.0, 0.0)
    return (a[0] / n, a[1] / n, a[2] / n)


def rotate_y(v: Vec3, angle: float) -> Vec3:
    c, s = math.cos(angle), math.sin(angle)
    return (v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c)


@dataclass(frozen=True)
class Box:
    """An oriented box: centre, half extents, yaw about the up axis."""

    centre: Vec3
    half: Vec3
    yaw: float = 0.0
    tag: str = ""

    def corners(self) -> list[Vec3]:
        hx, hy, hz = self.half
        local = [
            (-hx, -hy, -hz),
            (hx, -hy, -hz),
            (hx, -hy, hz),
            (-hx, -hy, hz),
            (-hx, hy, -hz),
            (hx, hy, -hz),
            (hx, hy, hz),
            (-hx, hy, hz),
        ]
        return [add(self.centre, rotate_y(p, self.yaw)) for p in local]

    def triangles(self) -> list[tuple[Vec3, Vec3, Vec3]]:
        c = self.corners()
        # bottom 0-3, top 4-7
        quads = [
            (c[0], c[1], c[2], c[3]),  # bottom
            (c[7], c[6], c[5], c[4]),  # top
            (c[0], c[4], c[5], c[1]),  # -z
            (c[1], c[5], c[6], c[2]),  # +x
            (c[2], c[6], c[7], c[3]),  # +z
            (c[3], c[7], c[4], c[0]),  # -x
        ]
        tris: list[tuple[Vec3, Vec3, Vec3]] = []
        for a, b, cc, d in quads:
            tris.append((a, b, cc))
            tris.append((a, cc, d))
        return tris


def wall_segments(
    a: tuple[float, float],
    b: tuple[float, float],
    height: float,
    thickness: float,
    base_y: float = 0.0,
    openings: Iterable[dict] | None = None,
) -> list[Box]:
    """Split a wall centreline into solid panels around its openings.

    Openings are positioned by ``centre`` (metres along a->b), ``width``,
    ``height`` and ``sill``. The result is a list of axis-local boxes that
    already carry the wall's yaw, so the caller can emit them directly.
    """

    ax, az = a
    bx, bz = b
    dx, dz = bx - ax, bz - az
    span = math.hypot(dx, dz)
    if span <= 1e-6:
        return []
    yaw = math.atan2(dz, dx)
    ux, uz = dx / span, dz / span

    cuts: list[tuple[float, float, float, float]] = []  # start, end, base, top
    cursor = 0.0
    for op in sorted(openings or [], key=lambda o: o["centre"]):
        start = max(0.0, op["centre"] - op["width"] / 2.0)
        end = min(span, op["centre"] + op["width"] / 2.0)
        if start - cursor > 1e-4:
            cuts.append((cursor, start, base_y, base_y + height))
        sill = base_y + op.get("sill", 0.0)
        top = sill + op["height"]
        if top < base_y + height - 1e-4:
            cuts.append((start, end, top, base_y + height))
        if sill > base_y + 1e-4:
            cuts.append((start, end, base_y, sill))
        cursor = max(cursor, end)
    if span - cursor > 1e-4:
        cuts.append((cursor, span, base_y, base_y + height))

    boxes: list[Box] = []
    for start, end, lo, hi in cuts:
        mid = (start + end) / 2.0
        cx = ax + ux * mid
        cz = az + uz * mid
        boxes.append(
            Box(
                centre=(cx, (lo + hi) / 2.0, cz),
                half=((end - start) / 2.0, (hi - lo) / 2.0, thickness / 2.0),
                yaw=yaw,
            )
        )
    return boxes


def quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3) -> list[tuple[Vec3, Vec3, Vec3]]:
    return [(a, b, c), (a, c, d)]


def triangle_normal(t: tuple[Vec3, Vec3, Vec3]) -> Vec3:
    return normalize(cross(sub(t[1], t[0]), sub(t[2], t[0])))


def area(t: tuple[Vec3, Vec3, Vec3]) -> float:
    return 0.5 * length(cross(sub(t[1], t[0]), sub(t[2], t[0])))


def sample_triangle(rng, t: tuple[Vec3, Vec3, Vec3]) -> Vec3:
    u = rng.random()
    v = rng.random()
    if u + v > 1.0:
        u, v = 1.0 - u, 1.0 - v
    a, b, c = t
    return (
        a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v,
        a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v,
        a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v,
    )


def polygon_area(poly: Sequence[tuple[float, float]]) -> float:
    total = 0.0
    for i in range(len(poly)):
        x1, z1 = poly[i]
        x2, z2 = poly[(i + 1) % len(poly)]
        total += x1 * z2 - x2 * z1
    return abs(total) / 2.0
