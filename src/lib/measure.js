/**
 * Measurement.
 *
 * A distance in a twin is only meaningful with two numbers attached: the
 * tolerance of the reconstruction, and the axis split. Both are returned here
 * so the UI cannot show a bare number that looks more precise than it is.
 */

import { bearing } from "./plan.js";
import { formatDelta, formatMetres } from "./units.js";

export function measure(a, b, { confidence = null, method = "surface-pick" } = {}) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const distance = Math.hypot(dx, dy, dz);
  const horizontal = Math.hypot(dx, dz);
  const vertical = Math.abs(dy);
  const tolerance = confidence == null ? null : Math.hypot(confidence, distance * (confidence / Math.max(0.5, distance)) * 0.5);
  return {
    distance,
    horizontal,
    vertical,
    dx,
    dy,
    dz,
    bearing: bearing([a[0], a[2]], [b[0], b[2]]),
    tolerance,
    method,
    from: [...a],
    to: [...b],
    label: formatMetres(distance),
    toleranceLabel: tolerance == null ? null : formatDelta(tolerance),
  };
}

export function midpoint(a, b) {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

export function snapToAxis(a, b, axis, threshold = 0.08) {
  const out = [...b];
  if (axis === "x" && Math.abs(a[2] - b[2]) < threshold) out[2] = a[2];
  if (axis === "z" && Math.abs(a[0] - b[0]) < threshold) out[0] = a[0];
  if (axis === "y" && Math.abs(a[0] - b[0]) < threshold && Math.abs(a[2] - b[2]) < threshold) {
    out[0] = a[0];
    out[2] = a[2];
  }
  return out;
}
