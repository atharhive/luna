/**
 * Turn the semantic structure into plan-view obstacles.
 *
 * Walls are centre lines with a thickness; a door is a real gap, a window is
 * not (it still blocks a wheelchair). Objects contribute their footprint. The
 * audit engine only ever sees this flat list, so adding a new source of
 * geometry later (LiDAR, a mesh slice) means writing one adapter.
 */

import { normalize, perpendicular, scale, add, sub } from "./plan.js";

const DOOR_SILL_MAX = 0.05;

export function wallPolygons(wall) {
  const a = wall.a;
  const b = wall.b;
  const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (span < 1e-6) return [];
  const dir = normalize(sub(b, a));
  const n = scale(perpendicular(dir), (wall.thickness ?? 0.12) / 2);

  const gaps = (wall.openings ?? [])
    .filter((o) => o.type === "door" && (o.sill ?? 0) <= DOOR_SILL_MAX)
    .map((o) => [Math.max(0, o.centre - o.width / 2), Math.min(span, o.centre + o.width / 2)])
    .sort((x, y) => x[0] - y[0]);

  const spans = [];
  let cursor = 0;
  for (const [start, end] of gaps) {
    if (start - cursor > 1e-4) spans.push([cursor, start]);
    cursor = Math.max(cursor, end);
  }
  if (span - cursor > 1e-4) spans.push([cursor, span]);

  return spans.map(([s0, s1]) => {
    const p0 = add(a, scale(dir, s0));
    const p1 = add(a, scale(dir, s1));
    return [add(p0, n), add(p1, n), add(p1, scale(n, -1)), add(p0, scale(n, -1))];
  });
}

export function objectPolygon(object) {
  if (Array.isArray(object.footprint) && object.footprint.length >= 3) return object.footprint;
  const box = object.box;
  if (!box) return null;
  const [cx, cy, cz] = box.centre;
  const [sx, , sz] = box.size;
  const yaw = box.yaw ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [
    [-sx / 2, -sz / 2],
    [sx / 2, -sz / 2],
    [sx / 2, sz / 2],
    [-sx / 2, sz / 2],
  ].map(([x, z]) => [cx + x * cos + z * sin, cz - x * sin + z * cos]);
}

export function buildObstacles(structure) {
  const obstacles = [];
  for (const wall of structure.walls ?? []) {
    for (const poly of wallPolygons(wall)) {
      obstacles.push({ kind: "wall", id: wall.id, poly });
    }
  }
  for (const object of structure.objects ?? []) {
    const poly = objectPolygon(object);
    if (poly) {
      obstacles.push({ kind: "object", id: object.id, label: object.label ?? object.id, poly });
    }
  }
  return obstacles;
}

/** Obstacles that matter for a walking route at a given height band. */
export function blockingObstacles(obstacles, maxHeight = 2.0) {
  return obstacles.filter((o) => o.kind !== "object" || (o.height ?? 0) >= 0.25);
}
