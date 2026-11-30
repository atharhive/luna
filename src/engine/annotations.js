import * as THREE from "three";

/**
 * Annotation layers: labels, measurement geometry, audit pins and route
 * ribbons. Everything here is disposable and tagged, so a re-run of the audit
 * never leaves stale markers in the scene.
 */

const SEVERITY_COLOUR = {
  critical: 0xff5d63,
  major: 0xf2b455,
  minor: 0x6aa6ff,
  info: 0x9aa7b2,
};

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function makeLabel(text, { accent = "#35d3a4", height = 0.24, mono = true } = {}) {
  const scale = 64;
  const font = `${mono ? "600" : "500"} ${scale * 0.46}px ${mono ? "JetBrains Mono, monospace" : "Inter, sans-serif"}`;
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const textWidth = Math.ceil(probe.measureText(text).width);

  const padX = 22;
  const canvas = document.createElement("canvas");
  canvas.width = textWidth + padX * 2;
  canvas.height = scale;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "rgba(8, 10, 12, 0.9)";
  roundedRect(ctx, 1, 1, canvas.width - 2, canvas.height - 2, 14);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = font;
  ctx.fillStyle = "#f2f6f8";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  const aspect = canvas.width / canvas.height;
  sprite.scale.set(height * aspect, height, 1);
  sprite.renderOrder = 20;
  sprite.userData.dispose = () => {
    texture.dispose();
    material.dispose();
  };
  return sprite;
}

function disposeGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse?.((o) => {
      o.userData?.dispose?.();
      o.geometry?.dispose?.();
      if (o.material && o.material !== group.userData.sharedMaterial) o.material.dispose?.();
    });
  }
}

export class MeasureLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = "measure";
    scene.add(this.group);
    this.points = [];
    this.onChange = null;
  }

  get ready() {
    return this.points.length === 2;
  }

  add(point) {
    if (this.points.length >= 2) this.reset();
    const p = new THREE.Vector3(...point);
    this.points.push(p);
    this._marker(p, this.points.length === 1 ? 0x35d3a4 : 0xffb454);
    this._rebuild();
    this.onChange?.(this.points);
    return this.points.length;
  }

  _marker(p, colour) {
    const geom = new THREE.SphereGeometry(0.022, 16, 12);
    const mat = new THREE.MeshBasicMaterial({ color: colour, depthTest: false });
    const dot = new THREE.Mesh(geom, mat);
    dot.position.copy(p);
    dot.renderOrder = 15;
    this.group.add(dot);
  }

  _rebuild() {
    for (const child of [...this.group.children]) {
      if (child.userData.dynamic) {
        this.group.remove(child);
        child.traverse?.((o) => {
          o.userData?.dispose?.();
          o.geometry?.dispose?.();
          o.material?.dispose?.();
        });
      }
    }
    if (this.points.length < 2) return;

    const [a, b] = this.points;
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-5) return;

    const geom = new THREE.CylinderGeometry(0.006, 0.006, len, 8);
    geom.translate(0, len / 2, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffb454, depthTest: false });
    const bar = new THREE.Mesh(geom, mat);
    bar.position.copy(a);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    bar.renderOrder = 16;
    bar.userData.dynamic = true;
    this.group.add(bar);

    const label = makeLabel(`${len.toFixed(3)} m`, { accent: "#ffb454", height: 0.17 });
    label.position.copy(a.clone().add(b).multiplyScalar(0.5)).add(new THREE.Vector3(0, 0.14, 0));
    label.userData.dynamic = true;
    this.group.add(label);
  }

  reset() {
    disposeGroup(this.group);
    this.points = [];
    this.onChange?.(this.points);
  }

  setVisible(visible) {
    this.group.visible = visible;
  }
}

export class AuditLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = "audit";
    scene.add(this.group);
    this.markers = new Map();
    this.selected = null;
  }

  render(findings, { showMinor = false } = {}) {
    this.clear();
    for (const f of findings) {
      if (!f.at) continue;
      if (!showMinor && f.severity === "minor") continue;
      const colour = SEVERITY_COLOUR[f.severity] ?? 0x9aa7b2;
      const group = new THREE.Group();
      group.position.set(f.at[0], 0, f.at[2]);

      const stemHeight = Math.max(0.6, f.at[1]);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, stemHeight, 6),
        new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.55 }),
      );
      stem.position.y = stemHeight / 2;
      group.add(stem);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 18, 14),
        new THREE.MeshBasicMaterial({ color: colour, depthTest: false }),
      );
      head.position.y = f.at[1];
      head.renderOrder = 14;
      group.add(head);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.16, 0.19, 32),
        new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: true, opacity: 0.75 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.01;
      group.add(ring);

      group.userData.finding = f;
      group.userData.head = head;
      this.group.add(group);
      this.markers.set(f.id, group);
    }
  }

  clear() {
    disposeGroup(this.group);
    this.markers.clear();
    this.selected = null;
  }

  focus(id) {
    for (const [key, group] of this.markers) {
      const active = key === id;
      const head = group.userData.head;
      if (head) head.scale.setScalar(active ? 2.1 : 1);
    }
    this.selected = id;
  }

  setVisible(visible) {
    this.group.visible = visible;
  }
}

export class RouteLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = "route";
    scene.add(this.group);
  }

  render(path, { colour = 0x35d3a4 } = {}) {
    this.clear();
    if (!path?.length) return;
    const points = path.map((p) => new THREE.Vector3(p[0], p[1] + 0.03, p[2]));
    const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.08);
    const samples = Math.max(24, Math.round(curve.getLength() * 8));
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, samples, 0.022, 6, false),
      new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.92, depthTest: false }),
    );
    tube.renderOrder = 12;
    this.group.add(tube);

    const arrowMat = new THREE.MeshBasicMaterial({ color: colour, depthTest: false });
    const total = curve.getLength();
    for (let d = 0.9; d < total - 0.3; d += 1.6) {
      const t = d / total;
      const p = curve.getPointAt(t);
      const tangent = curve.getTangentAt(t);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.16, 10), arrowMat);
      cone.position.copy(p);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent.clone().normalize());
      cone.renderOrder = 13;
      this.group.add(cone);
    }

    const end = points[points.length - 1];
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.14, 0.18, 28),
      new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(end.x, end.y + 0.01, end.z);
    this.group.add(ring);
  }

  clear() {
    disposeGroup(this.group);
  }

  setVisible(visible) {
    this.group.visible = visible;
  }
}

export class PoiLayer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = "pois";
    scene.add(this.group);
    this.markers = new Map();
  }

  render(pois, { activeId = null } = {}) {
    this.clear();
    for (const poi of pois) {
      const group = new THREE.Group();
      group.position.set(poi.at[0], poi.at[1], poi.at[2]);
      const colour = activeId === poi.id ? 0x35d3a4 : 0xdce7f0;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 14, 10),
        new THREE.MeshBasicMaterial({ color: colour, depthTest: false }),
      );
      dot.renderOrder = 11;
      group.add(dot);
      group.userData.poi = poi;
      group.userData.dot = dot;
      this.group.add(group);
      this.markers.set(poi.id, group);
    }
  }

  labels(pois, { activeId = null } = {}) {
    for (const child of [...this.group.children]) {
      if (child.userData.label) {
        this.group.remove(child);
        child.userData.dispose?.();
      }
    }
    for (const poi of pois) {
      const label = makeLabel(poi.name, {
        accent: activeId === poi.id ? "#35d3a4" : "rgba(220,231,240,0.5)",
        height: 0.15,
      });
      label.position.set(poi.at[0], poi.at[1] + 0.22, poi.at[2]);
      label.userData.label = true;
      this.group.add(label);
    }
  }

  clear() {
    disposeGroup(this.group);
    this.markers.clear();
  }

  setVisible(visible) {
    this.group.visible = visible;
  }
}
