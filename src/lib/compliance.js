/**
 * The audit engine.
 *
 * Rules are data (id, clause, threshold), checks are functions over the
 * structure. Every finding carries the element it came from and the point in
 * the twin where it lives, so the viewer can put a marker on the actual door
 * instead of printing a table nobody can act on.
 *
 * Thresholds follow the published accessibility standards:
 *   ADA 2010 Standards for Accessible Design (28 CFR Part 35)
 *   NBC 2016, Part 3, Section 3.11 (Accessibility)
 */

import { bestTurningCircle, minWidthAlongPath } from "./clearance.js";
import { buildObstacles, objectPolygon, wallPolygons } from "./obstacles.js";
import { distanceToPolygonEdge, pointInPolygon, round } from "./plan.js";

export const STANDARDS = {
  "ADA-2010": {
    id: "ADA-2010",
    label: "ADA 2010 (US)",
    doorClearWidth: { value: 0.815, clause: "404.2.3" },
    corridorWidth: { value: 0.915, clause: "403.5.1" },
    route: { clause: "206.2.1" },
    maxLevelChange: { value: 0.013, clause: "303.2" },
    maxRampSlope: { value: 1 / 12, clause: "405.2" },
    turningDiameter: { value: 1.525, clause: "304.3.1" },
    headroom: { value: 2.03, clause: "307.2" },
  },
  "NBC-2016": {
    id: "NBC-2016",
    label: "NBC 2016 (India)",
    doorClearWidth: { value: 0.9, clause: "3.11.2" },
    corridorWidth: { value: 1.2, clause: "3.11.3" },
    route: { clause: "3.11.1" },
    maxLevelChange: { value: 0.013, clause: "3.11.4" },
    maxRampSlope: { value: 1 / 12, clause: "3.11.5" },
    turningDiameter: { value: 1.5, clause: "3.11.6" },
    headroom: { value: 2.1, clause: "3.11.7" },
  },
};

const SEVERITY_ORDER = { critical: 0, major: 1, minor: 2, info: 3 };

function finding(rule, standard, element, at, measured, required, extra = {}) {
  const direction = rule.direction ?? "min";
  const shortfall = required > 0
    ? (direction === "min" ? (required - measured) / required : (measured - required) / required)
    : 0;
  const severity = shortfall > 0.12 ? "critical" : shortfall > 0 ? "major" : "minor";
  const clause = typeof rule.clause === "function" ? rule.clause(standard) : rule.clause;
  return {
    id: `${rule.id}:${element.id}`,
    rule: rule.id,
    title: rule.title,
    standard: standard.id,
    clause,
    severity,
    measured: round(measured, 3),
    required: round(required, 3),
    unit: rule.unit,
    at,
    element: { kind: element.kind, id: element.id, label: element.label ?? element.id },
    detail: rule.describe(measured, required, element),
    ...extra,
  };
}

const RULES = [
  {
    id: "door.clear-width",
    title: "Door clear width",
    unit: "m",
    clause: (s) => s.doorClearWidth.clause,
    threshold: (s) => s.doorClearWidth.value,
    describe: (m, r, el) => `${el.label} clears ${m.toFixed(3)} m. Accessible route requires ${r.toFixed(3)} m.`,
    run(structure, standard) {
      const out = [];
      for (const wall of structure.walls ?? []) {
        for (const opening of wall.openings ?? []) {
          if (opening.type !== "door") continue;
          const required = this.threshold(standard);
          if (opening.width + 1e-6 < required) {
            const span = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
            const t = span > 0 ? opening.centre / span : 0;
            const at = [
              wall.a[0] + (wall.b[0] - wall.a[0]) * t,
              (opening.sill ?? 0) + 1.05,
              wall.a[1] + (wall.b[1] - wall.a[1]) * t,
            ];
            out.push(
              finding(this, standard,
                { kind: "door", id: opening.id, label: opening.id.replace(/^d-/, "").replace(/-/g, " ") },
                at, opening.width, required),
            );
          }
        }
      }
      return out;
    },
  },
  {
    id: "step.level-change",
    title: "Unramped level change",
    unit: "m",
    direction: "max",
    clause: (s) => s.maxLevelChange.clause,
    threshold: (s) => s.maxLevelChange.value,
    describe: (m, r, el) => `${el.label} rises ${(m * 100).toFixed(0)} cm with no ramp. Allowed without a ramp is ${(r * 1000).toFixed(0)} mm.`,
    run(structure, standard) {
      const required = this.threshold(standard);
      return (structure.steps ?? [])
        .filter((step) => step.rise > required + 1e-6)
        .map((step) =>
          finding(this, standard,
            { kind: "step", id: step.id, label: step.note ?? step.id },
            step.at, step.rise, required),
        );
    },
  },
  {
    id: "ramp.slope",
    title: "Ramp running slope",
    unit: "ratio",
    direction: "max",
    clause: (s) => s.maxRampSlope.clause,
    threshold: (s) => s.maxRampSlope.value,
    describe: (m, r, el) => `${el.label} runs at 1:${(1 / m).toFixed(1)} (${(m * 100).toFixed(1)}%). Maximum is 1:${(1 / r).toFixed(0)}.`,
    run(structure, standard) {
      const required = this.threshold(standard);
      const out = [];
      for (const ramp of structure.ramps ?? []) {
        const slope = ramp.run > 0 ? ramp.rise / ramp.run : 1;
        if (slope > required + 1e-6) {
          out.push(
            finding(this, standard,
              { kind: "ramp", id: ramp.id, label: ramp.id.replace(/-/g, " ") },
              ramp.at, round(slope, 4), required,
              { note: `rise ${(ramp.rise * 100).toFixed(0)} cm over ${ramp.run.toFixed(2)} m` }),
          );
        }
      }
      return out;
    },
  },
  {
    id: "ceiling.headroom",
    title: "Headroom under obstruction",
    unit: "m",
    clause: (s) => s.headroom.clause,
    threshold: (s) => s.headroom.value,
    describe: (m, r, el) => `${el.label} drops clear height to ${m.toFixed(2)} m. Required is ${r.toFixed(2)} m.`,
    run(structure, standard) {
      const required = this.threshold(standard);
      return (structure.soffits ?? [])
        .filter((s) => s.clearance < required - 1e-6)
        .map((soffit) =>
          finding(this, standard,
            { kind: "soffit", id: soffit.id, label: soffit.id.replace(/-/g, " ") },
            soffit.at, soffit.clearance, required),
        );
    },
  },
  {
    id: "space.turning-circle",
    title: "Turning space",
    unit: "m",
    clause: (s) => s.turningDiameter.clause,
    threshold: (s) => s.turningDiameter.value,
    describe: (m, r, el) => `${el.label} offers a ${m.toFixed(2)} m circle. A ${r.toFixed(2)} m turning circle is required.`,
    run(structure, standard) {
      const diameter = this.threshold(standard);
      const radius = diameter / 2;
      const obstacles = buildObstacles(structure);
      const out = [];
      for (const room of structure.rooms ?? []) {
        if (!room.polygon) continue;
        const roomObstacles = obstacles.filter((o) => {
          const centre = o.poly.reduce((acc, p) => [acc[0] + p[0] / o.poly.length, acc[1] + p[1] / o.poly.length], [0, 0]);
          return pointInPolygon(centre, room.polygon) || distanceToPolygonEdge(centre, room.polygon) < 1.5;
        });
        const best = bestTurningCircle(room, roomObstacles, radius);
        if (!best.fit) {
          out.push(
            finding(this, standard,
              { kind: "room", id: room.id, label: room.name ?? room.id },
              best.at ? [best.at[0], 1.0, best.at[1]] : null,
              round(best.clearance * 2, 3), diameter,
              { note: `largest clear circle found: ${(best.clearance * 2).toFixed(2)} m` }),
          );
        }
      }
      return out;
    },
  },
  {
    id: "route.reachable",
    title: "No accessible route",
    unit: "m",
    clause: (s) => s.route.clause,
    threshold: () => 1,
    describe: (m, r, el) => `No compliant route reaches ${el.label}.`,
    // Reachability is a property of the navigation graph, so the viewer
    // computes it and passes the results in.
    run() {
      return [];
    },
  },
];

/**
 * Reachability findings. The viewer routes from the entrance to every place
 * on the accessible navigation graph and hands the failures in, because only
 * the graph knows whether a body can physically get there.
 */
export function evaluateReachability(structure, results, standardId = "ADA-2010") {
  const standard = STANDARDS[standardId] ?? STANDARDS["ADA-2010"];
  const rule = RULES.find((r) => r.id === "route.reachable");
  const out = [];
  for (const result of results) {
    if (result.ok) continue;
    out.push({
      id: `${rule.id}:${result.poiId}`,
      rule: rule.id,
      title: rule.title,
      standard: standard.id,
      clause: standard.route.clause,
      severity: "critical",
      measured: null,
      required: null,
      unit: "m",
      at: result.at ?? null,
      element: { kind: "poi", id: result.poiId, label: result.label },
      detail: result.reason ?? `No route reaches ${result.label} at this accessibility profile.`,
    });
  }
  return out;
}

export function evaluate(structure, { standard = "ADA-2010", reachability = [] } = {}) {
  const profile = STANDARDS[standard] ?? STANDARDS["ADA-2010"];
  let findings = [];
  for (const rule of RULES) {
    findings.push(...rule.run(structure, profile));
  }
  if (reachability.length) findings.push(...evaluateReachability(structure, reachability, standard));
  findings.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  const counts = { critical: 0, major: 0, minor: 0, info: 0 };
  for (const f of findings) counts[f.severity] = (counts[f.severity] ?? 0) + 1;

  const checks = RULES.length + reachability.length;
  const failed = counts.critical + counts.major;
  return {
    standard: profile.id,
    label: profile.label,
    findings,
    counts,
    checks,
    passRate: checks ? Math.max(0, 1 - failed / checks) : 1,
    generated: new Date().toISOString(),
  };
}

export function ruleCatalogue() {
  return RULES.map((r) => ({ id: r.id, title: r.title, unit: r.unit }));
}

export function obstacleIndex(structure) {
  return {
    obstacles: buildObstacles(structure),
    polygons: (structure.objects ?? []).map((o) => ({ id: o.id, poly: objectPolygon(o) })).filter((o) => o.poly),
    wallSpans: (structure.walls ?? []).flatMap((w) => wallPolygons(w)),
  };
}
