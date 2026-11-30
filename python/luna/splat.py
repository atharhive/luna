"""Write a standard 3D Gaussian Splatting PLY (the format trained by INRIA
3DGS, gsplat and every browser viewer in the ecosystem).

Conventions match the reference implementation:
  scale_i   = ln(sigma_i)
  opacity   = logit(alpha)
  f_dc_i    = (linear_rgb_i - 0.5) / 0.28209479177387814
Rotation is a normalised quaternion in (w, x, y, z) order.
"""

from __future__ import annotations

import math
import random
import struct
from dataclasses import dataclass, field

from .geom import Vec3, area, cross, dot, length, normalize, sample_triangle, triangle_normal

SH_C0 = 0.28209479177387814


def _srgb_to_linear(c: float) -> float:
    """Splat colours are linear; the authored palette is sRGB.

    A small exposure lift compensates for the alpha-weighted blending that
    stacks many low-opacity gaussians per pixel.
    """
    c = min(max(c, 0.0), 1.0)
    # A partial sRGB decode: physically correct linear colour is too dark for
    # an unlit splat scene, so midtones keep some of their authored value.
    return min(1.0, (c ** 1.75) * 1.05)


def _logit(alpha: float) -> float:
    a = min(max(alpha, 0.01), 0.99)
    return math.log(a / (1.0 - a))


def _quat_from_z(n: Vec3) -> tuple[float, float, float, float]:
    """Rotation taking +Z to the surface normal, emitted as (x, y, z, w).

    Spark's PLY reader maps rot_0..rot_3 onto (x, y, z, w), which is the
    convention used by the antimatter15 splat viewer rather than the original
    INRIA (w, x, y, z) ordering.
    """

    z = (0.0, 0.0, 1.0)
    nn = normalize(n)
    d = dot(z, nn)
    if d > 0.99999:
        return (0.0, 0.0, 0.0, 1.0)
    if d < -0.99999:
        return (1.0, 0.0, 0.0, 0.0)
    axis = cross(z, nn)
    s = math.sqrt(max((1.0 + d) * 2.0, 1e-6))
    return (axis[0] / s, axis[1] / s, axis[2] / s, 0.5 * s)


@dataclass
class SplatCloud:
    positions: list[float] = field(default_factory=list)
    colours: list[float] = field(default_factory=list)
    scales: list[float] = field(default_factory=list)
    opacities: list[float] = field(default_factory=list)
    rotations: list[float] = field(default_factory=list)

    @property
    def count(self) -> int:
        return len(self.positions) // 3

    def add(
        self,
        p: Vec3,
        rgb: Vec3,
        scale: float,
        alpha: float = 0.92,
        rng: random.Random | None = None,
        normal: Vec3 | None = None,
        flatten: float = 0.55,
    ) -> None:
        self.positions.extend(p)
        self.colours.extend((_srgb_to_linear(rgb[0]), _srgb_to_linear(rgb[1]), _srgb_to_linear(rgb[2])))
        jitter = 0.0 if rng is None else rng.uniform(-0.12, 0.12)
        if normal is None:
            self.scales.extend((math.log(max(scale, 1e-4)),) * 3)
            if rng is None:
                self.rotations.extend((1.0, 0.0, 0.0, 0.0))
            else:
                ax, ay, az = (rng.gauss(0, 1) for _ in range(3))
                norm = math.sqrt(ax * ax + ay * ay + az * az) or 1.0
                angle = rng.uniform(0, math.pi)
                s = math.sin(angle / 2.0)
                self.rotations.extend((math.cos(angle / 2.0), s * ax / norm, s * ay / norm, s * az / norm))
        else:
            # Surface-aligned gaussians: wide across the surface, thin along the
            # normal. This is what keeps a wall crisp instead of foggy.
            sx = max(scale, 1e-4)
            sy = max(scale * 0.92, 1e-4)
            sz = max(scale * flatten, 1e-4)
            self.scales.extend((math.log(sx), math.log(sy), math.log(sz)))
            self.rotations.extend(_quat_from_z(normal))
        self.opacities.append(_logit(alpha + jitter * 0.1))

    def sample_surface(
        self,
        triangles: list[tuple[Vec3, Vec3, Vec3]],
        colour: Vec3,
        density: float,
        scale: float,
        rng: random.Random,
        variance: float = 0.045,
    ) -> int:
        """Fill a surface with roughly ``density`` gaussians per square metre."""

        total = sum(area(t) for t in triangles)
        if total <= 0:
            return 0
        target = max(1, int(round(total * density)))
        weights = [area(t) / total for t in triangles]
        added = 0
        for _ in range(target):
            r = rng.random()
            acc = 0.0
            chosen = triangles[-1]
            for tri, w in zip(triangles, weights):
                acc += w
                if r <= acc:
                    chosen = tri
                    break
            p = sample_triangle(rng, chosen)
            tint = (
                colour[0] + rng.uniform(-variance, variance),
                colour[1] + rng.uniform(-variance, variance),
                colour[2] + rng.uniform(-variance, variance),
            )
            # Isotropic splats with a random rotation. Anisotropic,
            # surface-aligned gaussians are what a trained capture produces;
            # the authored fixture stays isotropic so it renders identically
            # in every splat viewer.
            self.add(p, tint, scale * rng.uniform(0.85, 1.1), rng=rng)
            added += 1
        return added

    def write_ply(self, path: str) -> int:
        n = self.count
        header = (
            "ply\n"
            "format binary_little_endian 1.0\n"
            "comment generated by luna-pipeline\n"
            f"element vertex {n}\n"
            "property float x\n"
            "property float y\n"
            "property float z\n"
            "property float nx\n"
            "property float ny\n"
            "property float nz\n"
            "property float f_dc_0\n"
            "property float f_dc_1\n"
            "property float f_dc_2\n"
            "property float opacity\n"
            "property float scale_0\n"
            "property float scale_1\n"
            "property float scale_2\n"
            "property float rot_0\n"
            "property float rot_1\n"
            "property float rot_2\n"
            "property float rot_3\n"
            "end_header\n"
        )
        with open(path, "wb") as fh:
            fh.write(header.encode("ascii"))
            for i in range(n):
                r, g, b = self.colours[i * 3 : i * 3 + 3]
                fh.write(
                    struct.pack(
                        "<17f",
                        self.positions[i * 3],
                        self.positions[i * 3 + 1],
                        self.positions[i * 3 + 2],
                        0.0,
                        0.0,
                        0.0,
                        (r - 0.5) / SH_C0,
                        (g - 0.5) / SH_C0,
                        (b - 0.5) / SH_C0,
                        self.opacities[i],
                        self.scales[i * 3],
                        self.scales[i * 3 + 1],
                        self.scales[i * 3 + 2],
                        self.rotations[i * 4],
                        self.rotations[i * 4 + 1],
                        self.rotations[i * 4 + 2],
                        self.rotations[i * 4 + 3],
                    )
                )
        return n
