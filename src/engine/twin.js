import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SplatMesh } from "@sparkjsdev/spark";

/**
 * Package loading and the visible shell.
 *
 * Two representations are built from one package:
 *   - a splat cloud, which is what the room looks like;
 *   - a shell of tagged meshes, which is what the room *is*.
 * The audit, the ruler and the planner all read the shell, never the pixels.
 */

export async function loadPackage(base) {
  const root = new URL(base, document.baseURI);
  if (!root.pathname.endsWith("/")) root.pathname += "/";

  const manifestUrl = new URL("manifest.json", root).href;
  const manifest = await fetch(manifestUrl).then((r) => {
    if (!r.ok) throw new Error(`manifest.json ${r.status}`);
    return r.json();
  });

  const structureUrl = new URL(manifest.assets.structure.path, root).href;
  const structure = await fetch(structureUrl).then((r) => {
    if (!r.ok) throw new Error(`structure.json ${r.status}`);
    return r.json();
  });

  return {
    base: root.href,
    manifest,
    structure,
    splatUrl: new URL(manifest.assets.splats.path, root).href,
    meshUrl: new URL(manifest.assets.mesh.path, root).href,
  };
}

const WALL_T = 0.12;

/** Split a wall into solid panels around its doors, including lintels. */
export function wallSegments(wall) {
  const [ax, az] = wall.a;
  const [bx, bz] = wall.b;
  const dx = bx - ax;
  const dz = bz - az;
  const span = Math.hypot(dx, dz);
  if (span < 1e-6) return [];
  const yaw = Math.atan2(-(dz / span), dx / span);
  const height = wall.height ?? 2.8;
  const thickness = wall.thickness ?? WALL_T;

  const cuts = [];
  let cursor = 0;
  const openings = [...(wall.openings ?? [])].sort((a, b) => a.centre - b.centre);
  for (const op of openings) {
    const start = Math.max(0, op.centre - op.width / 2);
    const end = Math.min(span, op.centre + op.width / 2);
    if (start - cursor > 1e-4) cuts.push([cursor, start, 0, height]);
    const sill = op.sill ?? 0;
    const top = sill + op.height;
    if (top < height - 1e-4) cuts.push([start, end, top, height]);
    if (sill > 1e-4) cuts.push([start, end, 0, sill]);
    cursor = Math.max(cursor, end);
  }
  if (span - cursor > 1e-4) cuts.push([cursor, span, 0, height]);

  return cuts.map(([s0, s1, lo, hi]) => {
    const mid = (s0 + s1) / 2;
    return {
      centre: [ax + (dx / span) * mid, (lo + hi) / 2, az + (dz / span) * mid],
      size: [s1 - s0, hi - lo, thickness],
      yaw,
    };
  });
}

const MATERIALS = {
  wall: new THREE.MeshStandardMaterial({ color: 0xaeb8c0, roughness: 0.94, metalness: 0.02 }),
  floor: new THREE.MeshStandardMaterial({ color: 0x2b3238, roughness: 0.9, metalness: 0.05 }),
  object: new THREE.MeshStandardMaterial({ color: 0x49545d, roughness: 0.85, metalness: 0.06 }),
  soffit: new THREE.MeshStandardMaterial({ color: 0x7d868d, roughness: 0.9 }),
  ramp: new THREE.MeshStandardMaterial({ color: 0x6b5f52, roughness: 0.95 }),
  ceiling: new THREE.MeshStandardMaterial({
    color: 0x11161a,
    roughness: 1,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
  }),
};

function tag(mesh, kind, id, label) {
  mesh.userData = { kind, elementId: id, label: label ?? id };
  mesh.matrixAutoUpdate = true;
  return mesh;
}

export function buildShell(structure, { ceiling = false } = {}) {
  const group = new THREE.Group();
  group.name = "shell";

  for (const room of structure.rooms ?? []) {
    if (!room.polygon || room.polygon.length < 3) continue;
    const level = (structure.levels ?? []).find((l) => l.id === room.level);
    const y = (level?.elevation ?? 0) + 0.004;
    const shape = new THREE.Shape(room.polygon.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, MATERIALS.floor);
    mesh.position.y = y;
    group.add(tag(mesh, "room", room.id, room.name));

    if (ceiling && room.ceiling) {
      const cap = new THREE.Mesh(geom.clone(), MATERIALS.ceiling);
      cap.position.y = room.ceiling;
      group.add(tag(cap, "ceiling", room.id, room.name));
    }
  }

  for (const wall of structure.walls ?? []) {
    for (const seg of wallSegments(wall)) {
      const geom = new THREE.BoxGeometry(seg.size[0], seg.size[1], seg.size[2]);
      const mesh = new THREE.Mesh(geom, MATERIALS.wall);
      mesh.position.set(...seg.centre);
      mesh.rotation.y = seg.yaw;
      group.add(tag(mesh, "wall", wall.id, wall.id.replace(/^w-/, "").replace(/-/g, " ")));
    }
  }

  for (const object of structure.objects ?? []) {
    if (!object.box) continue;
    const [cx, cy, cz] = object.box.centre;
    const [sx, sy, sz] = object.box.size;
    const geom = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geom, MATERIALS.object);
    mesh.position.set(cx, cy, cz);
    mesh.rotation.y = object.box.yaw ?? 0;
    group.add(tag(mesh, "object", object.id, object.label));
  }

  for (const soffit of structure.soffits ?? []) {
    const [x, y, z] = soffit.at;
    const [sx, sy, sz] = soffit.size ?? [1, 0.5, 1];
    const geom = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geom, MATERIALS.soffit);
    mesh.position.set(x, y + sy / 2, z);
    group.add(tag(mesh, "soffit", soffit.id, soffit.id.replace(/-/g, " ")));
  }

  for (const ramp of structure.ramps ?? []) {
    const [x, y, z] = ramp.at;
    const len = Math.hypot(ramp.run, ramp.rise);
    const angle = Math.atan2(ramp.rise, ramp.run);
    const geom = new THREE.BoxGeometry(ramp.width ?? 1.0, 0.04, len);
    const mesh = new THREE.Mesh(geom, MATERIALS.ramp);
    mesh.position.set(x, y, z);
    mesh.rotation.x = -angle;
    group.add(tag(mesh, "ramp", ramp.id, ramp.id.replace(/-/g, " ")));
  }

  group.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
      o.material.side = THREE.DoubleSide;
    }
  });
  return group;
}

/** Load the collision mesh; it is the authoritative surface for picking. */
export async function loadCollision(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  let source = null;
  gltf.scene.updateWorldMatrix(true, true);
  gltf.scene.traverse((o) => {
    if (!source && o.isMesh) source = o;
  });
  if (!source) throw new Error("collision.glb has no mesh");

  const geometry = source.geometry.clone().applyMatrix4(source.matrixWorld);
  geometry.computeVertexNormals();
  const material = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "collision";
  mesh.updateMatrixWorld(true);
  return mesh;
}

export async function loadSplats(url, { onProgress } = {}) {
  const splat = new SplatMesh({ url, onProgress });
  splat.name = "splats";
  return splat;
}
