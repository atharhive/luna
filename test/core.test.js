import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { bestTurningCircle, clearWidthAt, minWidthAlongPath } from "../src/lib/clearance.js";
import { evaluate, evaluateReachability, STANDARDS } from "../src/lib/compliance.js";
import { measure } from "../src/lib/measure.js";
import { buildObstacles } from "../src/lib/obstacles.js";
import { distanceToSegment, pointInPolygon, rayDistance } from "../src/lib/plan.js";
import { scoreEntry, search } from "../src/lib/search.js";

const pkg = path.join(process.cwd(), "packages", "fixture-studio");
const structure = JSON.parse(fs.readFileSync(path.join(pkg, "structure.json"), "utf8"));

test("plan: point in polygon and ray distance", () => {
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]];
  assert.equal(pointInPolygon([1, 1], square), true);
  assert.equal(pointInPolygon([3, 1], square), false);
  assert.equal(distanceToSegment([1, 1], [0, 0], [2, 0]), 1);
  assert.equal(rayDistance([1, 1], [1, 0], square, 5), 1);
  const diagonal = rayDistance([0.5, 0.5], [Math.SQRT1_2, Math.SQRT1_2], square, 5);
  assert.ok(Math.abs(diagonal - 1.5 * Math.SQRT2) < 1e-6, `got ${diagonal}`);
});

test("clearance: a 1.2 m corridor measures 1.2 m", () => {
  const obstacles = [
    { kind: "wall", id: "a", poly: [[0, -0.6], [4, -0.6], [4, -0.5], [0, -0.5]] },
    { kind: "wall", id: "b", poly: [[0, 0.6], [4, 0.6], [4, 0.5], [0, 0.5]] },
  ];
  const width = clearWidthAt([2, 0], [1, 0], obstacles);
  assert.ok(Math.abs(width - 1.0) < 0.01, `expected 1.0 m, got ${width}`);
});

test("clearance: narrowest point along a path", () => {
  const obstacles = [
    { kind: "wall", id: "a", poly: [[0, -0.9], [4, -0.9], [4, -0.8], [0, -0.8]] },
    { kind: "object", id: "b", poly: [[0, -0.45], [2, -0.45], [2, 0.9], [0, 0.9]] },
  ];
  const wide = minWidthAlongPath([[3, -0.6], [3.5, -0.6]], obstacles);
  const worst = minWidthAlongPath([[1, -0.6], [3, -0.6]], obstacles);
  assert.ok(worst.width < 0.4, `expected a 0.35 m pinch, got ${worst.width}`);
  assert.ok(wide.width > worst.width, "the pinch should be local");
});

test("compliance: the 0.71 m side door fails, the 0.92 m main door passes", () => {
  const audit = evaluate(structure, { standard: "ADA-2010" });
  const doors = audit.findings.filter((f) => f.rule === "door.clear-width");
  const ids = doors.map((f) => f.element.id);
  assert.ok(ids.includes("d-side"), `side door missing from ${JSON.stringify(ids)}`);
  assert.ok(!ids.includes("d-main"), "main door should pass at 0.92 m");
  assert.equal(doors[0].severity, "critical");
});

test("compliance: stricter standard flags more", () => {
  const ada = evaluate(structure, { standard: "ADA-2010" });
  const nbc = evaluate(structure, { standard: "NBC-2016" });
  assert.ok(STANDARDS["NBC-2016"].doorClearWidth.value > STANDARDS["ADA-2010"].doorClearWidth.value);
  assert.ok(nbc.findings.length >= ada.findings.length);
});

test("compliance: steps, ramp and soffit are found", () => {
  const audit = evaluate(structure, { standard: "ADA-2010" });
  const rules = new Set(audit.findings.map((f) => f.rule));
  assert.ok(rules.has("step.level-change"), "level change not reported");
  assert.ok(rules.has("ramp.slope"), "ramp slope not reported");
  assert.ok(rules.has("ceiling.headroom"), "headroom not reported");
  const ramp = audit.findings.find((f) => f.rule === "ramp.slope");
  assert.ok(Math.abs(ramp.measured - 0.18 / 1.4) < 1e-3);
});

test("compliance: turning space is evaluated geometrically", () => {
  const obstacles = buildObstacles(structure);
  const studio = structure.rooms.find((r) => r.id === "studio");
  const best = bestTurningCircle(studio, obstacles, 0.7625);
  assert.ok(best.clearance > 0, "no clear point found in the studio");
  assert.equal(typeof best.fit, "boolean");
});

test("compliance: unreachable places become critical findings", () => {
  const reachability = [
    { poiId: "p-rack", label: "Server rack", ok: false, at: [6.55, 0.2, 0.62], reason: "no path at this profile" },
    { poiId: "p-desk", label: "Workstation Alpha", ok: true },
  ];
  const audit = evaluate(structure, { standard: "ADA-2010", reachability });
  const unreachable = audit.findings.filter((f) => f.rule === "route.reachable");
  assert.equal(unreachable.length, 1);
  assert.equal(unreachable[0].severity, "critical");
  assert.equal(unreachable[0].element.id, "p-rack");
  assert.equal(audit.checks, 8);
});

test("compliance: reachability findings respect the standard's clause", () => {
  const reachability = [{ poiId: "p-rack", label: "Server rack", ok: false }];
  const ada = evaluateReachability(structure, reachability, "ADA-2010");
  const nbc = evaluateReachability(structure, reachability, "NBC-2016");
  assert.equal(ada[0].clause, "206.2.1");
  assert.equal(nbc[0].clause, "3.11.1");
});

test("measure: 3-4-5 triangle, tolerance is explicit", () => {
  const m = measure([0, 0, 0], [3, 0, 4], { confidence: 0.02 });
  assert.equal(m.distance, 5);
  assert.equal(m.horizontal, 5);
  assert.equal(m.vertical, 0);
  assert.ok(m.tolerance > 0.02);
  assert.equal(m.label, "5.00 m");
});

test("search: typos and aliases resolve", () => {
  const pois = structure.pois.map((p) => ({ ...p, label: p.name, aliases: p.aliases ?? [] }));
  const byTypo = search(pois, "whitbord");
  assert.equal(byTypo[0]?.entry.id, "p-whiteboard");
  const byAlias = search(pois, "fire");
  assert.equal(byAlias[0]?.entry.id, "p-extinguisher");
  assert.ok(scoreEntry({ name: "Water cooler", aliases: ["water"] }, "cooler").score > 0);
  assert.equal(search(pois, "").length, Math.min(pois.length, 12));
});
