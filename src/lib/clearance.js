/**
 * Clear-width and turning-space analysis.
 *
 * These are the measurements a wheelchair user actually experiences: can I get
 * through, can I turn around. Both are computed from the plan geometry, not
 * read from a form, so the number in the report is the number in the building.
 */

import {
  add,
  distanceToPolygonEdge,
  dot,
  length,
  normalize,
  perpendicular,
  pointInPolygon,
  rayDistance,
  scale,
  signedDistance,
  sub,
} from "./plan.js";

export const DEFAULT_CLEAR_CAP = 6.0;

/** Clear width across a point, measured perpendicular to the travel direction. */
export function clearWidthAt(point, direction, obstacles, cap = DEFAULT_CLEAR_CAP) {
  const n = perpendicular(normalize(direction));
  let width = 0;
  for (const side of [n, scale(n, -1)]) {
    let nearest = cap;
    for (const obstacle of obstacles) {
      const d = rayDistance(point, side, obstacle.poly, cap);
      if (d < nearest) nearest = d;
    }
    width += nearest;
  }
  return Math.min(width, cap);
}

/**
 * Walk a polyline and return the narrowest cross-section.
 * `step` is the sampling interval in metres.
 */
export function minWidthAlongPath(points, obstacles, step = 0.1, cap = DEFAULT_CLEAR_CAP) {
  let best = { width: Infinity, at: points[0] ?? [0, 0], index: 0, direction: [0, 1] };
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const dir = sub(b, a);
    const len = length(dir);
    if (len < 1e-6) continue;
    const samples = Math.max(1, Math.ceil(len / step));
    for (let s = 0; s <= samples; s += 1) {
      const t = s / samples;
      const p = add(a, scale(dir, t));
      const width = clearWidthAt(p, dir, obstacles, cap);
      if (width < best.width) {
        best = { width, at: p, index: i, direction: normalize(dir) };
      }
    }
  }
  return best;
}

/**
 * Largest circle that fits inside a room, as a grid search.
 * Returns the best candidate even when nothing reaches the required radius, so
 * the UI can show how short the space falls.
 */
export function bestTurningCircle(room, obstacles, radius = 0.7625, step = 0.15) {
  const poly = room.polygon;
  if (!poly || poly.length < 3) return { fit: false, at: null, clearance: 0, radius };

  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }

  let best = { fit: false, at: null, clearance: 0, radius };
  for (let x = minX + step; x <= maxX - step; x += step) {
    for (let z = minZ + step; z <= maxZ - step; z += step) {
      const p = [x, z];
      if (!pointInPolygon(p, poly)) continue;
      const toEdge = distanceToPolygonEdge(p, poly);
      let clearance = toEdge;
      let blocked = false;
      for (const obstacle of obstacles) {
        const d = signedDistance(p, obstacle.poly);
        if (d <= 0) {
          blocked = true;
          break;
        }
        if (d < clearance) clearance = d;
      }
      if (blocked) continue;
      if (clearance > best.clearance) {
        best = { fit: clearance >= radius, at: p, clearance, radius };
      }
    }
  }
  return best;
}

/** Signed distance from a point to the nearest obstacle, for heatmaps. */
export function clearanceField(points, obstacles) {
  return points.map((p) => {
    let best = Infinity;
    for (const obstacle of obstacles) {
      const d = signedDistance(p, obstacle.poly);
      if (d < best) best = d;
    }
    return best;
  });
}

/** Distance from a point to a POI in plan view, plus the 3D distance. */
export function planDistance(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function headingBetween(a, b) {
  const d = normalize(sub(b, a));
  return dot(d, [0, 1]);
}
