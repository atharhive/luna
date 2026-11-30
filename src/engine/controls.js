import * as THREE from "three";

/**
 * First-person controller with a real collision body.
 *
 * The camera is not allowed to pass through the reconstruction: three spheres
 * (shin, chest, eye) are pushed out of the closest triangle every frame. That
 * is why walking into the cabinet stops you, and why the measurement you take
 * afterwards is a measurement of the room rather than of a diorama.
 */

const EYE_HEIGHT = 1.62;
const BODY = [0.34, 1.02, 1.58];
const RADIUS = 0.29;
const STEP_UP = 0.32;

export class Walker {
  constructor(viewer, { mesh = null, bounds = null } = {}) {
    this.viewer = viewer;
    this.mesh = mesh;
    this.bvh = mesh?.geometry?.boundsTree ?? null;
    this.bounds = bounds;
    this.position = new THREE.Vector3(1.2, 0, 1.2);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.05;
    this.eye = EYE_HEIGHT;
    this.enabled = true;
    this.locked = false;
    this.speed = 1.45;
    this.keys = new Set();
    this.route = null;
    this.routeIndex = 0;
    this.routeSpeed = 1.25;
    this.onMove = null;

    this._tmp = new THREE.Vector3();
    this._closest = new THREE.Vector3();
    this._down = new THREE.Vector3(0, -1, 0);
    this._raycaster = new THREE.Raycaster();
    this._dragging = false;
    this._lastPointer = { x: 0, y: 0 };

    this._bind();
  }

  _bind() {
    const canvas = this.viewer.canvas;

    this._onKeyDown = (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const key = e.key.toLowerCase();
      if (["w", "a", "s", "d", "shift", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
        this.keys.add(key);
        if (this.route) this.stopWalk();
        e.preventDefault();
      }
    };
    this._onKeyUp = (e) => this.keys.delete(e.key.toLowerCase());

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._lastPointer = { x: e.clientX, y: e.clientY };
    };
    this._onPointerUp = () => {
      this._dragging = false;
    };
    this._onPointerMove = (e) => {
      if (this.locked) {
        this.yaw -= e.movementX * 0.0022;
        this.pitch -= e.movementY * 0.0022;
      } else if (this._dragging) {
        const dx = e.clientX - this._lastPointer.x;
        const dy = e.clientY - this._lastPointer.y;
        this.yaw -= dx * 0.005;
        this.pitch -= dy * 0.005;
        this._lastPointer = { x: e.clientX, y: e.clientY };
      } else {
        return;
      }
      this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
    };

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === canvas;
    };

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    canvas.addEventListener("pointerdown", this._onPointerDown);
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointermove", this._onPointerMove);
    document.addEventListener("pointerlockchange", this._onLockChange);
  }

  requestLock() {
    if (this.locked) return;
    this.viewer.canvas.requestPointerLock?.();
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  teleport(position, lookAt = null) {
    this.position.set(position[0], position[1], position[2]);
    if (lookAt) {
      const dx = lookAt[0] - position[0];
      const dz = lookAt[2] - position[2];
      this.yaw = Math.atan2(-dx, -dz);
      const dy = lookAt[1] - (position[1] + EYE_HEIGHT);
      const flat = Math.hypot(dx, dz) || 1;
      this.pitch = Math.atan2(dy, flat);
    }
    this.velocity.set(0, 0, 0);
    this.syncCamera();
  }

  lookAt(target) {
    const dx = target[0] - this.position.x;
    const dz = target[2] - this.position.z;
    this.yaw = Math.atan2(-dx, -dz);
    const dy = target[1] - (this.position.y + EYE_HEIGHT);
    this.pitch = Math.atan2(dy, Math.hypot(dx, dz) || 1);
  }

  walkPath(points) {
    if (!points || points.length < 2) return;
    this.route = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    this.routeIndex = 1;
  }

  stopWalk() {
    this.route = null;
  }

  get isWalking() {
    return Boolean(this.route);
  }

  update(dt) {
    if (!this.enabled) return;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    const wish = new THREE.Vector3();
    if (this.keys.has("w") || this.keys.has("arrowup")) wish.add(forward);
    if (this.keys.has("s") || this.keys.has("arrowdown")) wish.sub(forward);
    if (this.keys.has("d") || this.keys.has("arrowright")) wish.add(right);
    if (this.keys.has("a") || this.keys.has("arrowleft")) wish.sub(right);

    if (this.route) {
      const target = this.route[this.routeIndex];
      if (!target) {
        this.stopWalk();
      } else {
        const to = target.clone().sub(this.position);
        to.y = 0;
        const distance = to.length();
        if (distance < 0.18) {
          this.routeIndex += 1;
          if (this.routeIndex >= this.route.length) this.stopWalk();
        } else {
          wish.copy(to.normalize());
          this.lookForward(to);
        }
      }
    } else if (wish.lengthSq() > 0) {
      wish.normalize();
    }

    const sprint = this.keys.has("shift");
    const targetSpeed = (sprint ? 2.6 : this.speed) * (this.route ? this.routeSpeed / this.speed : 1);
    const desired = wish.multiplyScalar(targetSpeed);
    this.velocity.x += (desired.x - this.velocity.x) * Math.min(1, dt * 12);
    this.velocity.z += (desired.z - this.velocity.z) * Math.min(1, dt * 12);

    const next = this.position.clone().addScaledVector(this.velocity, dt);
    this._resolve(next);
    this._ground(next, dt);

    if (this.bounds) {
      const m = 0.2;
      next.x = Math.max(this.bounds.min[0] + m, Math.min(this.bounds.max[0] - m, next.x));
      next.z = Math.max(this.bounds.min[2] + m, Math.min(this.bounds.max[2] - m, next.z));
    }

    this.position.copy(next);
    this.syncCamera();
    this.onMove?.(this.position, this.yaw);
  }

  _lookForward(dir) {
    const targetYaw = Math.atan2(-dir.x, -dir.z);
    let delta = targetYaw - this.yaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.yaw += delta * 0.12;
  }

  _resolve(next) {
    if (!this.bvh) return;
    for (let iteration = 0; iteration < 3; iteration += 1) {
      let pushed = false;
      for (const height of BODY) {
        const point = this._tmp.set(next.x, next.y + height, next.z);
        const hit = this.bvh.closestPointToPoint(point, this._closest, 0, RADIUS);
        if (hit && hit.distance < RADIUS) {
          const dx = point.x - hit.point.x;
          const dz = point.z - hit.point.z;
          const len = Math.hypot(dx, dz);
          if (len > 1e-4) {
            const push = RADIUS - hit.distance;
            next.x += (dx / len) * push;
            next.z += (dz / len) * push;
            pushed = true;
          }
        }
      }
      if (!pushed) break;
    }
  }

  _ground(next, dt) {
    if (!this.mesh) return;
    this._raycaster.set(this._tmp.set(next.x, next.y + 1.1, next.z), this._down);
    this._raycaster.far = 3.5;
    const hits = this._raycaster.intersectObject(this.mesh, false);
    if (!hits.length) return;
    const floor = hits[0].point.y;
    if (Math.abs(floor - next.y) <= STEP_UP) {
      next.y += (floor - next.y) * Math.min(1, dt * 18);
    }
  }

  syncCamera() {
    this.viewer.camera.position.set(this.position.x, this.position.y + this.eye, this.position.z);
    this.viewer.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
  }
}
