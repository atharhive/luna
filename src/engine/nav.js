import * as THREE from "three";
import { NavMeshQuery, init as initRecast } from "recast-navigation";
import { NavMeshHelper, threeToSoloNavMesh } from "@recast-navigation/three";

/**
 * Navigation is generated from the reconstructed collision mesh at load time,
 * never from the splats and never from a hand-drawn grid. If the geometry
 * changes, the routes change with it.
 *
 * A profile is an accessibility policy expressed as a physics number: the
 * agent radius is the widest body the planner is allowed to squeeze through.
 * Two profiles make the policy visible: the same room, two different routes,
 * occasionally no route at all.
 */

export const PROFILES = {
  visitor: {
    id: "visitor",
    label: "Visitor",
    hint: "0.72 m clear, 45° slope",
    radius: 0.34,
    height: 2.0,
    climb: 0.18,
    slopeAngle: 45,
    colour: 0x6aa6ff,
  },
  wheelchair: {
    id: "wheelchair",
    label: "Wheelchair",
    hint: "0.96 m clear, 1:12 slope",
    radius: 0.45,
    height: 2.0,
    climb: 0.05,
    slopeAngle: (Math.atan(1 / 12) * 180) / Math.PI,
    colour: 0x35d3a4,
  },
};

const CELL = 0.06;

let recastReady = null;
function ensureRecast() {
  if (!recastReady) recastReady = initRecast();
  return recastReady;
}

/**
 * Remove surfaces that are too steep for a profile, before Recast sees them.
 *
 * Recast's own slope filter only classifies a triangle as walkable or not; it
 * still keeps steep faces as obstacles, which lets a ramp stay climbable in
 * some builds. For an accessibility tool the policy has to be explicit, so a
 * profile deletes the surfaces it forbids: floors (normal.y ~ 1) and walls
 * (normal.y ~ 0) survive, ramps between the wall cutoff and the profile limit
 * do not.
 */
function stripSteepSurfaces(geometry, maxSlopeDeg, wallCutoff = 0.35) {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const limit = Math.cos((maxSlopeDeg * Math.PI) / 180);
  if (!position) return geometry;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const normal = new THREE.Vector3();

  const triangles = index ? index.count : position.count;
  const kept = [];
  let removed = 0;

  for (let i = 0; i < triangles; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    a.fromBufferAttribute(position, ia);
    b.fromBufferAttribute(position, ib);
    c.fromBufferAttribute(position, ic);
    normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
    const up = Math.abs(normal.y);
    if (up < limit && up > wallCutoff) {
      removed += 1;
      continue;
    }
    kept.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }

  if (!removed) return geometry;
  const filtered = new THREE.BufferGeometry();
  filtered.setAttribute("position", new THREE.Float32BufferAttribute(kept, 3));
  filtered.userData.removedTriangles = removed;
  return filtered;
}

export async function buildNavMesh(mesh, profile = PROFILES.visitor) {
  await ensureRecast();
  const started = performance.now();
  const geometry = stripSteepSurfaces(mesh.geometry, profile.slopeAngle ?? 45);
  const source = geometry === mesh.geometry ? mesh : new THREE.Mesh(geometry, mesh.material);
  const config = {
    cs: CELL,
    ch: CELL,
    walkableSlopeAngle: profile.slopeAngle ?? 45,
    walkableHeight: Math.ceil(profile.height / CELL),
    walkableClimb: Math.ceil(profile.climb / CELL),
    walkableRadius: Math.ceil(profile.radius / CELL),
    maxEdgeLen: 12,
    maxSimplificationError: 1.3,
    minRegionArea: 8,
    mergeRegionArea: 20,
    maxVertsPerPoly: 6,
    detailSampleDist: 6,
    detailSampleMaxError: 1,
  };

  const result = threeToSoloNavMesh([source], config);
  if (!result.success) throw new Error(result.error ?? "navmesh generation failed");
  const { navMesh } = result;
  const query = new NavMeshQuery(navMesh);
  const ms = performance.now() - started;

  const helper = new NavMeshHelper(navMesh, {
    navMeshMaterial: new THREE.MeshBasicMaterial({
      color: profile.colour,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  });
  helper.name = "navmesh";
  helper.visible = false;

  return {
    navMesh,
    query,
    helper,
    profile,
    ms,
    removedTriangles: geometry.userData?.removedTriangles ?? 0,
    effectiveRadius: (Math.ceil(profile.radius / CELL) * CELL),
    polys: navMesh.getMaxTiles ? countPolygons(helper) : 0,
  };
}

function countPolygons(helper) {
  try {
    const geom = helper.mesh?.geometry;
    if (!geom) return 0;
    const index = geom.getIndex();
    return index ? index.count / 3 : geom.getAttribute("position").count / 3;
  } catch {
    return 0;
  }
}

export function snapToNavMesh(nav, point) {
  const p = typeof point.x === "number" ? point : new THREE.Vector3(...point);
  try {
    const res = nav.query.findClosestPoint(
      { x: p.x, y: p.y, z: p.z },
      { halfExtents: { x: 2, y: 2, z: 2 } },
    );
    if (res?.success && res.point) {
      // Detour returns its own Vector3 type; the query API only accepts plain
      // objects, and mixing them silently fails.
      return { x: res.point.x, y: res.point.y, z: res.point.z };
    }
  } catch {
    /* older API shape */
  }
  return { x: p.x, y: p.y, z: p.z };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export function findPath(nav, from, to) {
  if (!nav) return { ok: false, points: [], length: 0, reason: "no navmesh" };
  _a.set(from[0], from[1], from[2]);
  _b.set(to[0], to[1], to[2]);
  const start = snapToNavMesh(nav, _a);
  const end = snapToNavMesh(nav, _b);

  // A destination that snaps far away is not reachable, it is merely nearby.
  // Furniture places route to the floor beside them, so the tolerance is the
  // width of a person plus a stride.
  const miss = Math.hypot(end.x - to[0], end.z - to[2]);
  if (miss > 1.6) {
    return {
      ok: false,
      points: [],
      length: 0,
      miss,
      reason: `the nearest walkable point is ${miss.toFixed(1)} m from this place`,
    };
  }

  let result;
  try {
    result = nav.query.computePath(start, end, { maxPathPolys: 512, maxStraightPathPoints: 512 });
  } catch (err) {
    return { ok: false, points: [], length: 0, reason: String(err) };
  }

  if (!result?.success || !result.path?.length) {
    return { ok: false, points: [], length: 0, reason: "no route at this profile" };
  }

  const points = result.path.map((p) => [p.x, p.y, p.z]);
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    length += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
      points[i][2] - points[i - 1][2],
    );
  }
  return { ok: true, points, length, start: points[0], end: points[points.length - 1] };
}

/** Route length for every POI from a fixed origin, in one pass. */
export function routeTable(nav, structure, origin) {
  return (structure.pois ?? []).map((poi) => {
    const path = findPath(nav, origin, poi.at);
    return { poi, path };
  });
}
