import * as THREE from "three";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";

import { Viewer } from "./engine/viewer.js";
import { buildShell, loadCollision, loadPackage, loadSplats } from "./engine/twin.js";
import { Walker } from "./engine/controls.js";
import { buildNavMesh, findPath, PROFILES } from "./engine/nav.js";
import { AuditLayer, MeasureLayer, PoiLayer, RouteLayer } from "./engine/annotations.js";
import { Minimap } from "./engine/minimap.js";
import { evaluate } from "./lib/compliance.js";
import { buildObstacles } from "./lib/obstacles.js";
import { minWidthAlongPath } from "./lib/clearance.js";
import { findingEntries, poiEntries, search } from "./lib/search.js";
import { measure } from "./lib/measure.js";
import { formatDelta, formatDuration, formatMetres } from "./lib/units.js";

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  pkg: null,
  structure: null,
  manifest: null,
  layer: "splat",
  tool: null,
  standard: "ADA-2010",
  profile: "visitor",
  nav: null,
  audit: null,
  route: null,
  routePoi: null,
  selectedFinding: null,
  measurements: [],
  showMinor: true,
  busy: false,
};

const scene = {
  viewer: null,
  shell: null,
  collision: null,
  splats: null,
  walker: null,
  measure: null,
  auditLayer: null,
  routeLayer: null,
  poiLayer: null,
  minimap: null,
};

const SPAWN = [1.05, 0, 0.62];
const SPAWN_LOOK = [3.8, 1.35, 4.4];
const ORIGIN_ID = "p-entrance";
const PARAMS = new URLSearchParams(location.search);
const SKIP_SPLATS = PARAMS.has("nosplat");

boot();

async function boot() {
  window.addEventListener("error", (e) => fail(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => fail(e.reason));

  try {
    const viewer = new Viewer($("#stage"));
    scene.viewer = viewer;

    setBoot("reading manifest");
    const base = new URLSearchParams(location.search).get("pkg") ?? "./packages/fixture-studio/";
    const pkg = await loadPackage(base);
    state.pkg = pkg;
    state.structure = pkg.structure;
    state.manifest = pkg.manifest;

    setBoot("building shell");
    scene.shell = viewer.add(buildShell(pkg.structure));
    scene.shell.visible = false;

    setBoot("loading collision mesh");
    scene.collision = await loadCollision(pkg.meshUrl);
    scene.collision.geometry.computeBoundsTree();
    viewer.add(scene.collision);

    setBoot("streaming splats");
    if (SKIP_SPLATS) {
      scene.splats = null;
    } else {
      scene.splats = await loadSplats(pkg.splatUrl);
      viewer.add(scene.splats);
    }

    setBoot("placing camera");
    scene.walker = new Walker(viewer, {
      mesh: scene.collision,
      bounds: pkg.structure.bounds,
    });
    scene.measure = new MeasureLayer(viewer.scene);
    scene.auditLayer = new AuditLayer(viewer.scene);
    scene.routeLayer = new RouteLayer(viewer.scene);
    scene.poiLayer = new PoiLayer(viewer.scene);
    scene.poiLayer.render(pkg.structure.pois ?? []);
    scene.minimap = new Minimap($("#minimap"), pkg.structure);

    scene.walker.position.set(SPAWN[0], 0, SPAWN[2]);
    scene.walker.teleport(SPAWN, SPAWN_LOOK);

    viewer.onFrame((dt) => {
      scene.walker.update(dt);
      updateMinimap();
    });
    viewer.start();

    setBoot("generating navmeshes");
    await buildNavs();

    setBoot("running audit");
    runAudit({ silent: true });

    paintHeader();
    renderOverview();
    wireUi();
    if (SKIP_SPLATS) {
      viewer.renderer.setPixelRatio(1);
      setLayer("structure");
    }
    $("#boot").classList.add("done");
  } catch (err) {
    fail(err);
  }
}

function fail(err) {
  const message = err?.stack ?? err?.message ?? String(err);
  console.error(err);
  setBoot("failed to open package");
  const box = $("#boot-error");
  box.classList.remove("hidden");
  box.textContent = `${message}\n\nIf you are running from a checkout: npm run fixture, then npm run dev.`;
}

function setBoot(text) {
  const el = $("#boot-stage");
  if (el) el.textContent = text;
}

/* ------------------------------------------------------------------ header */

function paintHeader() {
  const { manifest, structure } = state;
  $("#pkg-name").textContent = manifest.name ?? manifest.id;
  const badge = $("#pkg-badge");
  const synthetic = manifest.provenance?.synthetic;
  badge.textContent = synthetic ? "synthetic fixture" : "captured";
  badge.className = `badge ${synthetic ? "synthetic" : "captured"}`;
  $("#m-splats").textContent = manifest.stats?.splats ? compact(manifest.stats.splats) : (manifest.assets?.splats?.count ? compact(manifest.assets.splats.count) : "—");
  const conf = manifest.scale?.confidence_m;
  $("#m-scale").textContent = conf == null ? "declared" : conf === 0 ? "exact" : formatDelta(conf);
  $("#m-nav").textContent = scene.nav ? `${scene.nav.polys}` : "—";
  $("#hint").textContent = synthetic
    ? "Synthetic fixture · metal geometry is authored, not captured · drag to look, WASD to walk"
    : `Captured · scale ${conf == null ? "unreported" : formatDelta(conf)} · drag to look, WASD to walk`;
  const rooms = structure.rooms?.length ?? 0;
  $("#map-room").textContent = `${rooms} rooms · ${(structure.pois ?? []).length} places`;
}

function compact(n) {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

/* ------------------------------------------------------------------- layers */

function setLayer(layer) {
  state.layer = layer;
  for (const btn of $$("[data-layer]")) btn.classList.toggle("is-active", btn.dataset.layer === layer);
  if (scene.splats) scene.splats.visible = layer === "splat" || layer === "structure";
  if (scene.shell) scene.shell.visible = layer === "structure" || layer === "nav";
  if (scene.nav) scene.nav.helper.visible = layer === "nav";
}

/* ---------------------------------------------------------------- navmesh */

async function buildNavs() {
  state.navs = {};
  for (const id of Object.keys(PROFILES)) {
    try {
      const nav = await buildNavMesh(scene.collision, PROFILES[id]);
      nav.helper.visible = false;
      scene.viewer.add(nav.helper);
      state.navs[id] = nav;
    } catch (err) {
      state.navError = String(err?.stack ?? err);
      console.error(err);
    }
  }
  if (state.navs.visitor) selectProfile("visitor", { silent: true });
}

function selectProfile(id, { silent = false } = {}) {
  const nav = state.navs?.[id];
  if (!nav) return;
  state.profile = id;
  scene.nav = nav;
  state.nav = nav;
  for (const [key, candidate] of Object.entries(state.navs)) {
    candidate.helper.visible = key === id && state.layer === "nav";
  }
  $("#m-nav").textContent = `${nav.polys}`;
  if (!silent) toast(`${PROFILES[id].label} · ${nav.polys} polys · ${PROFILES[id].hint}`);
}

/* ------------------------------------------------------------------ audit */

function reachability() {
  const nav = state.navs?.wheelchair;
  const pois = state.structure.pois ?? [];
  const origin = pois.find((p) => p.id === ORIGIN_ID)?.at ?? SPAWN;
  if (!nav) return [];
  const slope = `1:${(1 / Math.tan((nav.profile.slopeAngle * Math.PI) / 180)).toFixed(0)}`;
  return pois.map((poi) => {
    if (poi.id === ORIGIN_ID) return { poiId: poi.id, label: poi.name, ok: true };
    const path = findPath(nav, origin, poi.at);
    return {
      poiId: poi.id,
      label: poi.name,
      at: poi.at,
      ok: path.ok,
      reason: path.ok
        ? null
        : `No path with a ${nav.profile.radius.toFixed(2)} m agent radius, a ${(nav.profile.climb * 100).toFixed(0)} cm step limit and a ${slope} slope limit.`,
    };
  });
}

function runAudit({ silent = false } = {}) {
  state.reachability = reachability();
  state.audit = evaluate(state.structure, { standard: state.standard, reachability: state.reachability });
  scene.auditLayer.render(state.audit.findings, { showMinor: state.showMinor });
  scene.auditLayer.setVisible(state.tool === "audit");
  if (!silent) toast(`${state.audit.findings.length} findings · ${state.audit.label}`);
  if (state.tool === "audit") renderAudit();
}

/* ------------------------------------------------------------------ route */

function computeRoute(poiId) {
  const poi = (state.structure.pois ?? []).find((p) => p.id === poiId);
  if (!poi || !scene.nav) return;
  state.routePoi = poi;
  const origin = scene.walker.position;
  const path = findPath(scene.nav, [origin.x, origin.y, origin.z], poi.at);
  let narrowest = null;
  if (path.ok) {
    const obstacles = buildObstacles(state.structure);
    const worst = minWidthAlongPath(path.points.map((p) => [p[0], p[2]]), obstacles, 0.15);
    if (Number.isFinite(worst.width)) narrowest = worst;
  }
  state.route = { ...path, poi, narrowest };
  if (path.ok) {
    scene.routeLayer.render(path.points, { colour: scene.nav.profile.colour });
    scene.poiLayer.render(state.structure.pois ?? [], { activeId: poi.id });
  } else {
    scene.routeLayer.clear();
  }
  renderRoute();
  updateMinimap();
}

/* ------------------------------------------------------------------- UI */

function setTool(tool) {
  state.tool = state.tool === tool ? null : tool;
  for (const btn of $$("[data-tool]")) btn.classList.toggle("is-active", btn.dataset.tool === state.tool);
  $("#crosshair").classList.toggle("hidden", state.tool !== "measure");

  if (state.tool === "measure") {
    scene.auditLayer.setVisible(false);
  } else {
    scene.measure.setVisible(scene.measure.points.length > 0);
    scene.auditLayer.setVisible(state.tool === "audit");
  }
  if (state.tool !== "route") {
    scene.routeLayer.setVisible(true);
  }

  if (state.tool === "measure") renderMeasure();
  else if (state.tool === "audit") renderAudit();
  else if (state.tool === "route") renderRoute();
  else if (state.tool === "places") renderPlaces();
  else renderOverview();
}

function wireUi() {
  for (const btn of $$("[data-layer]")) {
    btn.addEventListener("click", () => setLayer(btn.dataset.layer));
  }
  for (const btn of $$("[data-tool]")) {
    btn.addEventListener("click", () => setTool(btn.dataset.tool));
  }

  $("#btn-ar").addEventListener("click", () => {
    toast("AR needs a WebXR device. Open this page on Android Chrome over HTTPS.");
  });

  $("#panel-body").addEventListener("click", onPanelClick);
  $("#panel-body").addEventListener("change", onPanelChange);
  $("#panel-body").addEventListener("input", onPanelInput);

  const canvas = $("#stage");
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => {
    downAt = { x: e.clientX, y: e.clientY };
    if (!state.tool) scene.walker.requestLock();
  });
  canvas.addEventListener("pointerup", (e) => {
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 5) return;
    if (state.tool === "measure") pickPoint(e);
    if (state.tool === "route") pickDestination(e);
  });

  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.toLowerCase();
    if (k === "1") setLayer("splat");
    if (k === "2") setLayer("structure");
    if (k === "3") setLayer("nav");
    if (k === "m") setTool("measure");
    if (k === "a") setTool("audit");
    if (k === "r") setTool("route");
    if (k === "p") setTool("places");
    if (k === "k" || ((e.metaKey || e.ctrlKey) && k === "k")) {
      e.preventDefault();
      openPalette();
    }
    if (k === "escape") {
      closePalette();
      if (state.tool) setTool(state.tool);
      scene.walker.releaseLock();
    }
  });

  setInterval(() => {
    $("#m-fps").textContent = scene.viewer ? String(scene.viewer.fps) : "—";
  }, 500);

  updateMinimap();
}

/* --------------------------------------------------------------- picking */

function pickPoint(event) {
  const hits = scene.viewer.raycast(event, [scene.collision], false);
  if (!hits.length) return;
  const p = hits[0].point;
  const count = scene.measure.add([p.x, p.y, p.z]);
  if (count === 2) {
    const [a, b] = scene.measure.points;
    const result = measure([a.x, a.y, a.z], [b.x, b.y, b.z], {
      confidence: state.manifest.scale?.confidence_m ?? null,
    });
    state.measurements.unshift(result);
    state.measurements = state.measurements.slice(0, 6);
  }
  renderMeasure();
}

function pickDestination(event) {
  const hits = scene.viewer.raycast(event, [scene.collision], false);
  if (!hits.length || !scene.nav) return;
  const p = hits[0].point;
  const poi = nearestPoi(p);
  if (poi && Math.hypot(poi.at[0] - p.x, poi.at[2] - p.z) < 1.6) {
    computeRoute(poi.id);
    return;
  }
  state.routePoi = { id: "free", name: "Selected point", at: [p.x, p.y, p.z] };
  const origin = scene.walker.position;
  const path = findPath(scene.nav, [origin.x, origin.y, origin.z], [p.x, 0.05, p.z]);
  state.route = { ...path, poi: state.routePoi };
  if (path.ok) scene.routeLayer.render(path.points, { colour: scene.nav.profile.colour });
  renderRoute();
}

function nearestPoi(point) {
  let best = null;
  let bestD = Infinity;
  for (const poi of state.structure.pois ?? []) {
    const d = Math.hypot(poi.at[0] - point.x, poi.at[2] - point.z);
    if (d < bestD) {
      bestD = d;
      best = poi;
    }
  }
  return best;
}

/* --------------------------------------------------------------- panels */

function panelShell({ kicker, title, sub = "", body = "", close = true }) {
  return `
    <div class="panel-head">
      <div>
        <div class="panel-kicker">${kicker}</div>
        <h2 class="panel-title">${title}</h2>
        ${sub ? `<div class="panel-sub">${sub}</div>` : ""}
      </div>
      ${close ? `<button class="icon-btn" data-action="close" title="Close">×</button>` : ""}
    </div>
    ${body}
  `;
}

function renderOverview() {
  const { manifest, structure } = state;
  if (!manifest) return;
  const synthetic = manifest.provenance?.synthetic;
  const conf = manifest.scale?.confidence_m;
  const stages = (manifest.stages ?? [])
    .map((s) => `<div class="kv"><span>${s.stage}</span><b>${s.ms} ms</b></div>`)
    .join("");
  const body = `
    <div class="hero-readout">
      <div class="value">${manifest.stats?.splats ? compact(manifest.stats.splats) : compact(manifest.assets?.splats?.count ?? 0)}</div>
      <div class="tol">gaussian splats · ${manifest.stats?.triangles ?? manifest.assets?.mesh?.triangles ?? 0} collision triangles</div>
      <div class="label">${synthetic ? "authored fixture, not a capture" : "captured twin"}</div>
    </div>

    <div class="readout">
      <div class="cell"><span>rooms</span><b>${structure.rooms?.length ?? 0}</b></div>
      <div class="cell"><span>places</span><b>${(structure.pois ?? []).length}</b></div>
      <div class="cell"><span>scale</span><b class="small">${conf == null ? "unreported" : conf === 0 ? "exact" : formatDelta(conf)}</b></div>
      <div class="cell"><span>navmesh</span><b class="small">${scene.nav ? `${scene.nav.polys} polys` : "—"}</b></div>
    </div>

    <div class="field"><label>Pipeline</label>${stages || '<div class="kv"><span>no stages recorded</span></div>'}</div>

    <div class="note ${synthetic ? "warn" : ""}">
      ${
        synthetic
          ? "This package is a procedural fixture used to exercise the engine without a GPU. Every dimension is authored, the viewer says so, and the manifest marks it synthetic."
          : "This package was reconstructed from a capture. The tolerance above is the measured scale confidence, not a claim."
      }
    </div>

    <div class="btn-row">
      <button class="btn primary" data-action="tool" data-tool="audit">Run audit</button>
      <button class="btn ghost" data-action="tool" data-tool="measure">Measure</button>
    </div>
    <div class="btn-row">
      <a class="btn ghost" href="./capture.html" target="_blank" rel="noreferrer" style="text-align:center;text-decoration:none">Open capture copilot</a>
    </div>
  `;
  setPanel(panelShell({ kicker: "PACKAGE", title: manifest.name ?? manifest.id, sub: "What is loaded, what it cost, and how much to trust it.", body }));
}

function renderMeasure() {
  const points = scene.measure.points;
  const latest = state.measurements[0];
  const conf = state.manifest.scale?.confidence_m;

  let hero = `
    <div class="hero-readout">
      <div class="value">—</div>
      <div class="tol">pick two points on the reconstructed surface</div>
      <div class="label">${points.length === 0 ? "waiting for the first pick" : "waiting for the second pick"}</div>
    </div>`;

  if (latest && points.length === 2) {
    hero = `
      <div class="hero-readout">
        <div class="value">${latest.distance.toFixed(3)}<span style="font-size:15px;letter-spacing:0"> m</span></div>
        <div class="tol">${latest.toleranceLabel ? `${latest.toleranceLabel} tolerance` : "tolerance unreported"}</div>
        <div class="label">${latest.horizontal.toFixed(2)} m horizontal · ${(latest.vertical * 100).toFixed(0)} cm vertical</div>
      </div>`;
  }

  const history = state.measurements
    .slice(1)
    .map(
      (m, i) => `
      <div class="row">
        <span class="dot"></span>
        <div class="row-main">
          <div class="row-title"><span>Measurement ${i + 2}</span><span class="num">${m.distance.toFixed(3)} m</span></div>
          <div class="row-detail">bearing ${((m.bearing + 360) % 360).toFixed(0)}° · vertical ${(m.vertical * 100).toFixed(0)} cm</div>
        </div>
      </div>`,
    )
    .join("");

  const body = `
    ${hero}
    <div class="readout">
      <div class="cell"><span>horizontal</span><b class="small">${latest ? `${latest.horizontal.toFixed(3)} m` : "—"}</b></div>
      <div class="cell"><span>vertical</span><b class="small">${latest ? `${(latest.vertical * 100).toFixed(1)} cm` : "—"}</b></div>
    </div>
    <div class="note">
      ${
        conf == null
          ? "This package does not report a scale confidence, so the reading is shown without a tolerance."
          : conf === 0
            ? "Scale is exact by construction in this fixture. A captured twin reports a measured tolerance here."
            : `Tolerance is derived from the package's measured scale confidence of ${formatDelta(conf)}.`
      }
    </div>
    ${history ? `<div class="field"><label>Session</label><div class="list">${history}</div></div>` : ""}
    <div class="btn-row">
      <button class="btn" data-action="measure-clear">Clear</button>
      <button class="btn primary" data-action="measure-copy" ${latest ? "" : "disabled"}>Copy reading</button>
    </div>
  `;
  setPanel(panelShell({ kicker: "INSTRUMENT", title: "Measure", sub: "Click two points. The number is the reconstruction's, not the model's.", body }));
}

function renderAudit() {
  const audit = state.audit;
  const counts = audit?.counts ?? { critical: 0, major: 0, minor: 0 };
  const rows = (audit?.findings ?? [])
    .map(
      (f) => `
      <button class="row sev-${f.severity} ${state.selectedFinding === f.id ? "is-selected" : ""}" data-action="audit-select" data-id="${f.id}">
        <span class="dot"></span>
        <div class="row-main">
          <div class="row-title"><span>${f.title}</span><span class="num">${f.unit === "ratio" ? `1:${(1 / f.measured).toFixed(1)}` : formatMetres(f.measured)}</span></div>
          <div class="row-detail">${f.detail}</div>
          <div class="row-meta">${f.clause} · ${f.standard} · ${f.severity}</div>
        </div>
      </button>`,
    )
    .join("");

  const body = `
    <div class="seg">
      <button data-action="standard" data-value="ADA-2010" class="${state.standard === "ADA-2010" ? "is-active" : ""}">ADA 2010</button>
      <button data-action="standard" data-value="NBC-2016" class="${state.standard === "NBC-2016" ? "is-active" : ""}">NBC 2016</button>
    </div>

    <div class="readout">
      <div class="cell"><span>critical</span><b>${counts.critical}</b></div>
      <div class="cell"><span>major</span><b>${counts.major}</b></div>
      <div class="cell"><span>minor</span><b>${counts.minor}</b></div>
      <div class="cell"><span>pass rate</span><b class="small">${audit ? `${Math.round(audit.passRate * 100)}%` : "—"}</b></div>
    </div>

    <div class="gen-note">
      <div class="kv"><span>checks</span><b>${audit?.checks ?? 0}</b></div>
      <div class="kv"><span>places routed</span><b>${state.reachability?.length ?? 0}</b></div>
      <div class="kv"><span>profile</span><b>${PROFILES[state.profile].label}</b></div>
    </div>

    <div class="list">${rows || '<div class="note">No findings on this standard.</div>'}</div>

    <div class="btn-row">
      <button class="btn" data-action="audit-run">Re-run</button>
      <button class="btn primary" data-action="audit-export">Export report</button>
    </div>
    <div class="note">
      Door widths, level changes, ramp slopes and headroom are read from the structure layer. Route widths are measured on the
      planner's own path with the ${PROFILES[state.profile].label.toLowerCase()} profile.
    </div>
  `;
  setPanel(panelShell({ kicker: "COMPLIANCE", title: "Accessibility audit", sub: "Computed from geometry, clause by clause, with a marker on the element that fails.", body }));
}

function renderRoute() {
  const profile = PROFILES[state.profile];
  const route = state.route;
  const pois = state.structure.pois ?? [];
  const options = pois
    .map((p) => `<option value="${p.id}" ${state.routePoi?.id === p.id ? "selected" : ""}>${p.name}</option>`)
    .join("");

  const hero = route
    ? route.ok
      ? `<div class="hero-readout">
          <div class="value">${route.length.toFixed(2)}<span style="font-size:15px;letter-spacing:0"> m</span></div>
          <div class="tol">${formatDuration(route.length / 1.25)} at 1.25 m/s · ${route.points.length} waypoints${
            route.narrowest ? ` · narrowest ${route.narrowest.width.toFixed(2)} m` : ""
          }</div>
          <div class="label">to ${route.poi?.name ?? "point"}</div>
        </div>`
      : `<div class="hero-readout" style="border-color:rgba(255,93,99,.35);background:rgba(255,93,99,.06)">
          <div class="value" style="font-size:22px">No route</div>
          <div class="tol">${route.reason ?? "the planner could not reach the destination"}</div>
          <div class="label">at the ${profile.label.toLowerCase()} profile (${profile.hint})</div>
        </div>`
    : `<div class="hero-readout">
        <div class="value" style="font-size:22px">Pick a place</div>
        <div class="tol">choose a destination below, or click the floor in the twin</div>
        <div class="label">origin: current position</div>
      </div>`;

  const body = `
    <div class="seg">
      <button data-action="profile" data-value="visitor" class="${state.profile === "visitor" ? "is-active" : ""}">Visitor</button>
      <button data-action="profile" data-value="wheelchair" class="${state.profile === "wheelchair" ? "is-active" : ""}">Wheelchair</button>
    </div>
    ${hero}
    <div class="field">
      <label>Destination</label>
      <select data-action="destination">${options}</select>
    </div>
    <div class="readout">
      <div class="cell"><span>agent radius</span><b class="small">${profile.radius.toFixed(2)} m</b></div>
      <div class="cell"><span>clear width</span><b class="small">≈ ${(profile.radius * 2).toFixed(2)} m</b></div>
    </div>
    <div class="btn-row">
      <button class="btn primary" data-action="route-walk" ${route?.ok ? "" : "disabled"}>${scene.walker?.isWalking ? "Stop walking" : "Walk it"}</button>
      <button class="btn" data-action="route-clear">Clear</button>
    </div>
    <div class="note">
      Switching profile rebuilds the navigation mesh with a different agent radius. The same room can be reachable for a visitor
      and unreachable for a wheelchair, and this is the only honest way to show it.
    </div>
    <div class="gen-note">
      <div class="kv"><span>navmesh</span><b>${scene.nav ? `${scene.nav.polys} polys · ${scene.nav.ms.toFixed(0)} ms` : "—"}</b></div>
      <div class="kv"><span>voxel</span><b>0.06 m</b></div>
      <div class="kv"><span>step up</span><b>${profile.climb.toFixed(2)} m</b></div>
    </div>
  `;
  setPanel(panelShell({ kicker: "NAVIGATION", title: "Route", sub: "Detour pathfinding on a navmesh generated from the reconstruction.", body }));
}

function renderPlaces() {
  const origin = scene.walker?.position ?? { x: 0, z: 0 };
  const pois = [...(state.structure.pois ?? [])].sort(
    (a, b) => Math.hypot(a.at[0] - origin.x, a.at[2] - origin.z) - Math.hypot(b.at[0] - origin.x, b.at[2] - origin.z),
  );
  const rows = pois
    .map(
      (p) => `
      <button class="row ${state.routePoi?.id === p.id ? "is-selected" : ""}" data-action="place" data-id="${p.id}">
        <span class="dot"></span>
        <div class="row-main">
          <div class="row-title"><span>${p.name}</span><span class="num">${Math.hypot(p.at[0] - origin.x, p.at[2] - origin.z).toFixed(1)} m</span></div>
          <div class="row-detail">${p.category ?? "place"}${p.note ? ` · ${p.note}` : ""}</div>
        </div>
      </button>`,
    )
    .join("");

  const body = `
    <div class="field">
      <label>Search</label>
      <input type="text" id="place-search" placeholder="water, exit, rack…" autocomplete="off" />
    </div>
    <div class="list" id="place-list">${rows}</div>
    <div class="note">Every place is a point in the structure layer with a metric position, so search hits can be routed to.</div>
  `;
  setPanel(panelShell({ kicker: "INDEX", title: "Places", sub: "Typo-tolerant search over the twin's own vocabulary.", body }));
  scene.poiLayer.labels(state.structure.pois ?? []);
}

function renderRouteList() {
  /* reserved for a multi-destination view */
}

function setPanel(html) {
  $("#panel-body").innerHTML = html;
  $("#panel").dataset.empty = "false";
}

function closePanel() {
  $("#panel").dataset.empty = "true";
}

/* ----------------------------------------------------------- panel events */

function onPanelClick(event) {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;

  if (action === "close") {
    state.tool = null;
    for (const btn of $$("[data-tool]")) btn.classList.remove("is-active");
    closePanel();
  }

  if (action === "tool") setTool(el.dataset.tool);

  if (action === "measure-clear") {
    scene.measure.reset();
    renderMeasure();
  }

  if (action === "measure-copy") {
    const m = state.measurements[0];
    if (m) {
      const text = `${m.distance.toFixed(3)} m (${m.toleranceLabel ?? "no tolerance"}) · horizontal ${m.horizontal.toFixed(3)} m · vertical ${(m.vertical * 100).toFixed(1)} cm`;
      navigator.clipboard?.writeText(text);
      toast("Reading copied");
    }
  }

  if (action === "standard") {
    state.standard = el.dataset.value;
    runAudit();
    renderAudit();
  }

  if (action === "audit-run") runAudit();

  if (action === "audit-select") {
    const id = el.dataset.id;
    state.selectedFinding = id;
    scene.auditLayer.focus(id);
    const finding = state.audit.findings.find((f) => f.id === id);
    if (finding?.at) flyTo(finding.at);
    renderAudit();
  }

  if (action === "audit-export") exportReport();

  if (action === "profile") {
    selectProfile(el.dataset.value);
    if (state.routePoi) computeRoute(state.routePoi.id);
    renderRoute();
  }

  if (action === "place" || action === "select-place") {
    const poi = (state.structure.pois ?? []).find((p) => p.id === el.dataset.id);
    if (poi) {
      flyTo(poi.at);
      state.routePoi = poi;
      if (state.tool === "route") computeRoute(poi.id);
      else renderPlaces();
    }
  }

  if (action === "route-walk") {
    if (scene.walker.isWalking) {
      scene.walker.stopWalk();
      toast("Walking stopped");
    } else if (state.route?.ok) {
      scene.walker.walkPath(state.route.points);
      toast(`Walking ${state.route.length.toFixed(1)} m to ${state.route.poi?.name ?? "destination"}`);
    }
    renderRoute();
  }

  if (action === "route-clear") {
    state.route = null;
    state.routePoi = null;
    scene.routeLayer.clear();
    scene.poiLayer.render(state.structure.pois ?? []);
    renderRoute();
  }
}

function onPanelChange(event) {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  if (el.dataset.action === "destination") computeRoute(el.value);
}

function onPanelInput(event) {
  if (event.target.id !== "place-search") return;
  const query = event.target.value;
  const pois = state.structure.pois ?? [];
  const results = query.trim() ? search(poiEntries(state.structure), query).map((r) => r.entry.ref) : pois;
  const list = $("#place-list");
  if (!list) return;
  list.innerHTML = results
    .map(
      (p) => `
      <button class="row ${state.routePoi?.id === p.id ? "is-selected" : ""}" data-action="place" data-id="${p.id}">
        <span class="dot"></span>
        <div class="row-main">
          <div class="row-title"><span>${p.name}</span><span class="num">${p.category ?? "place"}</span></div>
          ${p.note ? `<div class="row-detail">${p.note}</div>` : ""}
        </div>
      </button>`,
    )
    .join("") || '<div class="note">No place matches that.</div>';
}

/* -------------------------------------------------------------------- fly */

function flyTo(target) {
  const walker = scene.walker;
  if (!walker) return;
  const bounds = state.structure.bounds;
  const back = new THREE.Vector3(1.25, 0, 1.25);
  let x = target[0] + back.x;
  let z = target[2] + back.z;
  x = Math.max(bounds.min[0] + 0.3, Math.min(bounds.max[0] - 0.3, x));
  z = Math.max(bounds.min[2] + 0.3, Math.min(bounds.max[2] - 0.3, z));
  const from = new THREE.Vector3(walker.position.x, walker.position.y, walker.position.z);
  const to = new THREE.Vector3(x, walker.position.y, z);
  const start = performance.now();
  const duration = 520;
  const tick = () => {
    const t = Math.min(1, (performance.now() - start) / duration);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    walker.position.lerpVectors(from, to, e);
    walker.syncCamera();
    walker.lookAt(target);
    if (t < 1) requestAnimationFrame(tick);
  };
  walker.stopWalk();
  tick();
}

/* ----------------------------------------------------------------- report */

function exportReport() {
  const audit = state.audit;
  const manifest = state.manifest;
  if (!audit) return;
  const rows = audit.findings
    .map(
      (f) => `
      <tr>
        <td class="sev ${f.severity}">${f.severity}</td>
        <td><strong>${f.title}</strong><br><span class="muted">${f.detail}</span></td>
        <td class="num">${f.unit === "ratio" ? `1:${(1 / f.measured).toFixed(1)}` : f.measured.toFixed(3)} m</td>
        <td class="num">${f.unit === "ratio" ? `1:${(1 / f.required).toFixed(0)}` : f.required.toFixed(3)} m</td>
        <td class="muted">${f.standard} ${f.clause}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Luna audit · ${manifest.name}</title>
  <style>
    body{font:13px/1.5 Inter,system-ui,sans-serif;color:#111;margin:36px;max-width:900px}
    h1{font-size:20px;margin:0 0 4px} .sub{color:#666;margin-bottom:22px}
    table{border-collapse:collapse;width:100%;margin-top:14px}
    th,td{border-bottom:1px solid #e5e5e5;padding:8px 6px;text-align:left;vertical-align:top;font-size:12px}
    th{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:#777}
    .num{font-family:ui-monospace,monospace;white-space:nowrap}
    .muted{color:#777} .sev{font-weight:600;text-transform:uppercase;font-size:10px}
    .critical{color:#c0262d} .major{color:#a86a00} .minor{color:#2c5fa8}
    .meta{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
    .meta div{border:1px solid #e5e5e5;border-radius:8px;padding:8px 10px}
    .meta span{display:block;font-size:9px;text-transform:uppercase;letter-spacing:.08em;color:#888}
    .meta b{font-family:ui-monospace,monospace;font-size:15px}
    footer{margin-top:26px;font-size:10px;color:#888;border-top:1px solid #eee;padding-top:10px}
  </style></head><body>
  <h1>${manifest.name} · accessibility audit</h1>
  <div class="sub">${audit.label} · generated ${new Date(audit.generated).toLocaleString()} · ${audit.checks} checks</div>
  <div class="meta">
    <div><span>critical</span><b>${audit.counts.critical}</b></div>
    <div><span>major</span><b>${audit.counts.major}</b></div>
    <div><span>minor</span><b>${audit.counts.minor}</b></div>
    <div><span>pass rate</span><b>${Math.round(audit.passRate * 100)}%</b></div>
  </div>
  <table>
    <thead><tr><th>Severity</th><th>Finding</th><th>Measured</th><th>Required</th><th>Clause</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <footer>
    Measurements are computed from the twin's structure layer, not from a form. Scale confidence:
    ${manifest.scale?.confidence_m == null ? "unreported" : `${(manifest.scale.confidence_m * 1000).toFixed(0)} mm`}.
    Package ${manifest.id} · ${manifest.provenance?.synthetic ? "synthetic fixture" : "captured twin"}.
  </footer>
  </body></html>`;

  const win = window.open("", "_blank");
  if (!win) {
    toast("Popup blocked. Allow popups to export the report.");
    return;
  }
  win.document.write(html);
  win.document.close();
  setTimeout(() => win.print(), 350);
}

/* ------------------------------------------------------------------ toast */

let toastTimer = null;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

/* ---------------------------------------------------------------- minimap */

let lastMap = 0;
function updateMinimap() {
  if (!scene.minimap || !scene.walker) return;
  const now = performance.now();
  if (now - lastMap < 80) return;
  lastMap = now;
  scene.minimap.render({
    position: scene.walker.position,
    yaw: scene.walker.yaw,
    path: state.route?.ok ? state.route.points : null,
    pois: state.structure.pois ?? [],
    activePoi: state.routePoi?.id ?? null,
    showPois: true,
  });
}

/* ---------------------------------------------------------------- palette */

let paletteIndex = 0;
let paletteItems = [];

function paletteEntries() {
  return [
    ...poiEntries(state.structure),
    ...findingEntries(state.audit?.findings ?? []),
    {
      kind: "command",
      id: "cmd-audit",
      name: "Run accessibility audit",
      label: "Run accessibility audit",
      category: "command",
      aliases: ["ada", "nbc", "compliance"],
      run: () => {
        setTool("audit");
        runAudit();
      },
    },
    {
      kind: "command",
      id: "cmd-wheelchair",
      name: "Switch to wheelchair profile",
      label: "Switch to wheelchair profile",
      category: "command",
      aliases: ["accessible", "profile"],
      run: () => {
        selectProfile("wheelchair");
        runAudit({ silent: true });
        setTool("route");
      },
    },
    {
      kind: "command",
      id: "cmd-nav",
      name: "Show navigation mesh",
      label: "Show navigation mesh",
      category: "command",
      aliases: ["navmesh", "nav"],
      run: () => setLayer("nav"),
    },
    {
      kind: "command",
      id: "cmd-report",
      name: "Export audit report",
      label: "Export audit report",
      category: "command",
      aliases: ["pdf", "print"],
      run: () => exportReport(),
    },
  ];
}

function openPalette() {
  const el = $("#palette");
  el.classList.remove("hidden");
  const input = $("#palette-input");
  input.value = "";
  input.focus();
  paletteItems = paletteEntries();
  paletteIndex = 0;
  paintPalette();
  input.oninput = () => {
    paletteItems = search(paletteEntries(), input.value, { limit: 10 }).map((r) => r.entry);
    if (!input.value.trim()) paletteItems = paletteEntries();
    paletteIndex = 0;
    paintPalette();
  };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown") {
      paletteIndex = Math.min(paletteItems.length - 1, paletteIndex + 1);
      paintPalette();
      e.preventDefault();
    }
    if (e.key === "ArrowUp") {
      paletteIndex = Math.max(0, paletteIndex - 1);
      paintPalette();
      e.preventDefault();
    }
    if (e.key === "Enter") {
      runPaletteItem(paletteItems[paletteIndex]);
      e.preventDefault();
    }
    if (e.key === "Escape") closePalette();
  };
}

function paintPalette() {
  const list = $("#palette-results");
  list.innerHTML = paletteItems
    .map(
      (item, i) => `
      <li class="${i === paletteIndex ? "is-active" : ""}" data-index="${i}">
        <span class="kind">${item.kind}</span>
        <span>${item.name}</span>
        <span class="where">${item.category ?? ""}</span>
      </li>`,
    )
    .join("");
  list.onclick = (e) => {
    const li = e.target.closest("li");
    if (li) runPaletteItem(paletteItems[Number(li.dataset.index)]);
  };
}

function closePalette() {
  $("#palette").classList.add("hidden");
}

function runPaletteItem(item) {
  if (!item) return;
  closePalette();
  if (item.kind === "poi") {
    flyTo(item.at);
    state.routePoi = item.ref;
    if (state.tool === "route") computeRoute(item.id);
  } else if (item.kind === "finding") {
    state.selectedFinding = item.id;
    setTool("audit");
    scene.auditLayer.focus(item.id);
    if (item.at) flyTo(item.at);
  } else if (item.kind === "command") {
    item.run();
  }
}

window.__luna = { state, scene, computeRoute, selectProfile, runAudit };
