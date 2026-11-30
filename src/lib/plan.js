/**
 * Planar geometry used by the audit engine. Plan coordinates are [x, z]:
 * the twin is Y-up, so every clearance question is a question about the floor
 * plan. Keeping this free of three.js means the rules are unit-testable in
 * plain node.
 */

export const EPS = 1e-9;

export function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

export function add(a, b) {
  return [a[0] + b[0], a[1] + b[1]];
}

export function scale(a, s) {
  return [a[0] * s, a[1] * s];
}

export function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1];
}

export function length(a) {
  return Math.hypot(a[0], a[1]);
}

export function normalize(a) {
  const n = length(a);
  return n < EPS ? [0, 0] : [a[0] / n, a[1] / n];
}

export function perpendicular(a) {
  return [-a[1], a[0]];
}

export function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function polygonArea(poly) {
  let total = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    total += x1 * z2 - x2 * z1;
  }
  return Math.abs(total) / 2;
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersects = zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi || EPS) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function distanceToSegment(p, a, b) {
  const ab = sub(b, a);
  const ap = sub(p, a);
  const denom = dot(ab, ab);
  const t = denom < EPS ? 0 : Math.max(0, Math.min(1, dot(ap, ab) / denom));
  return distance(p, add(a, scale(ab, t)));
}

export function distanceToPolygonEdge(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const d = distanceToSegment(p, poly[i], poly[(i + 1) % poly.length]);
    if (d < best) best = d;
  }
  return best;
}

/** 0 when inside the polygon, otherwise the distance to its boundary. */
export function signedDistance(p, poly) {
  if (pointInPolygon(p, poly)) return 0;
  return distanceToPolygonEdge(p, poly);
}

/**
 * Distance from p along the unit direction d to the first polygon edge.
 * Returns `maxDistance` when nothing is hit.
 */
export function rayDistance(p, d, poly, maxDistance = 8) {
  let best = maxDistance;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const r = sub(b, a);
    const denom = d[0] * r[1] - d[1] * r[0];
    if (Math.abs(denom) < 1e-12) continue;
    const diff = sub(a, p);
    const t = (diff[0] * r[1] - diff[1] * r[0]) / denom;
    const u = (diff[0] * d[1] - diff[1] * d[0]) / denom;
    if (t >= -1e-6 && t < best && u >= -1e-6 && u <= 1 + 1e-6) {
      best = Math.max(0, t);
    }
  }
  return best;
}

export function closestPointOnSegment(p, a, b) {
  const ab = sub(b, a);
  const denom = dot(ab, ab);
  const t = denom < EPS ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / denom));
  return add(a, scale(ab, t));
}

export function bearing(from, to) {
  // compass degrees, 0 = +z (north), clockwise
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  return (Math.atan2(dx, dz) * 180) / Math.PI;
}

export function round(value, digits = 3) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}
