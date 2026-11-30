/**
 * Unit handling. Everything inside Luna is metres; only the last metre to the
 * screen is formatted, so a measurement can never drift through a unit change.
 */

export const MM = 0.001;
export const CM = 0.01;

export function formatMetres(value, digits = 2) {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) < 1) return `${(value * 100).toFixed(0)} cm`;
  return `${value.toFixed(digits)} m`;
}

export function formatDelta(value, digits = 3) {
  if (!Number.isFinite(value)) return "± —";
  if (Math.abs(value) < 1) return `± ${(value * 1000).toFixed(0)} mm`;
  return `± ${value.toFixed(digits)} m`;
}

export function formatArea(value) {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(1)} m²`;
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

export function plural(count, one, many = `${one}s`) {
  return count === 1 ? one : many;
}
