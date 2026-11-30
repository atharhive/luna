import { wallPolygons } from "../lib/obstacles.js";

/**
 * Plan-view minimap: the same geometry the audit uses, drawn top-down.
 * North is up, so a judge can hold a printed floor plan next to it.
 */
export class Minimap {
  constructor(canvas, structure) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.structure = structure;
    this.bounds = structure.bounds ?? { min: [0, 0, 0], max: [10, 3, 10] };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvas.clientWidth * this.dpr || 240 * this.dpr;
    canvas.height = canvas.clientHeight * this.dpr || 180 * this.dpr;

    const w = this.bounds.max[0] - this.bounds.min[0];
    const h = this.bounds.max[2] - this.bounds.min[2];
    const pad = 14 * this.dpr;
    this.scale = Math.min(
      (canvas.width - pad * 2) / Math.max(w, 1e-3),
      (canvas.height - pad * 2) / Math.max(h, 1e-3),
    );
    this.offsetX = (canvas.width - w * this.scale) / 2;
    this.offsetY = (canvas.height - h * this.scale) / 2;
  }

  project(x, z) {
    return [
      this.offsetX + (x - this.bounds.min[0]) * this.scale,
      this.offsetY + (z - this.bounds.min[2]) * this.scale,
    ];
  }

  render({ position = null, yaw = 0, path = null, pois = [], activePoi = null, showPois = true } = {}) {
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    ctx.clearRect(0, 0, width, height);

    // rooms
    for (const room of this.structure.rooms ?? []) {
      if (!room.polygon) continue;
      ctx.beginPath();
      room.polygon.forEach(([x, z], i) => {
        const [px, py] = this.project(x, z);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,0.035)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1 * this.dpr;
      ctx.stroke();
    }

    // walls
    ctx.strokeStyle = "rgba(220,231,240,0.55)";
    ctx.lineCap = "round";
    for (const wall of this.structure.walls ?? []) {
      for (const poly of wallPolygons(wall)) {
        ctx.beginPath();
        poly.forEach(([x, z], i) => {
          const [px, py] = this.project(x, z);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = "rgba(220,231,240,0.42)";
        ctx.fill();
      }
    }

    // objects
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    for (const object of this.structure.objects ?? []) {
      const fp = object.footprint;
      if (!fp) continue;
      ctx.beginPath();
      fp.forEach(([x, z], i) => {
        const [px, py] = this.project(x, z);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
    }

    // route
    if (path?.length > 1) {
      ctx.beginPath();
      path.forEach((p, i) => {
        const [px, py] = this.project(p[0], p[2]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = "rgba(53,211,164,0.95)";
      ctx.lineWidth = 2.4 * this.dpr;
      ctx.stroke();
      const end = path[path.length - 1];
      const [ex, ey] = this.project(end[0], end[2]);
      ctx.beginPath();
      ctx.arc(ex, ey, 3.4 * this.dpr, 0, Math.PI * 2);
      ctx.fillStyle = "#35d3a4";
      ctx.fill();
    }

    // points of interest
    if (showPois) {
      for (const poi of pois) {
        const [px, py] = this.project(poi.at[0], poi.at[2]);
        const active = poi.id === activePoi;
        ctx.beginPath();
        ctx.arc(px, py, (active ? 3.4 : 2.1) * this.dpr, 0, Math.PI * 2);
        ctx.fillStyle = active ? "#35d3a4" : "rgba(220,231,240,0.65)";
        ctx.fill();
      }
    }

    // camera
    if (position) {
      const [px, py] = this.project(position.x, position.z);
      const dir = -yaw;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(dir);
      ctx.beginPath();
      ctx.moveTo(0, -6 * this.dpr);
      ctx.lineTo(4.4 * this.dpr, 5 * this.dpr);
      ctx.lineTo(-4.4 * this.dpr, 5 * this.dpr);
      ctx.closePath();
      ctx.fillStyle = "#6aa6ff";
      ctx.fill();

      const fov = 0.9;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 26 * this.dpr, -Math.PI / 2 - fov / 2, -Math.PI / 2 + fov / 2);
      ctx.closePath();
      ctx.fillStyle = "rgba(106,166,255,0.14)";
      ctx.fill();
      ctx.restore();
    }
  }
}
