import * as THREE from "three";
import { SparkRenderer } from "@sparkjsdev/spark";

/**
 * The renderer, the camera and the frame loop. Kept deliberately small: the
 * twin, the controller and the annotation layers all plug into it.
 */
export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: "high-performance",
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x07090b, 1);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090b);

    this.camera = new THREE.PerspectiveCamera(64, 1, 0.03, 160);
    this.camera.rotation.order = "YXZ";

    this.spark = new SparkRenderer({ renderer: this.renderer });
    this.scene.add(this.spark);

    const hemi = new THREE.HemisphereLight(0xdce7f0, 0x141a1e, 1.35);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(3.5, 7.5, 2.5);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0x8fb4ff, 0.45);
    fill.position.set(-5, 3.5, -4);
    this.scene.add(fill);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.clock = new THREE.Clock();
    this.updaters = new Set();
    this.fps = 0;
    this._frames = 0;
    this._acc = 0;

    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    this.resize();
  }

  add(object) {
    this.scene.add(object);
    return object;
  }

  remove(object) {
    this.scene.remove(object);
    if (object?.geometry) object.geometry.dispose?.();
  }

  onFrame(fn) {
    this.updaters.add(fn);
    return () => this.updaters.delete(fn);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.width = w;
    this.height = h;
  }

  /** Normalised device coordinates from a pointer event. */
  toNdc(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    return this.pointer;
  }

  raycast(event, objects, recursive = true) {
    this.raycaster.setFromCamera(this.toNdc(event), this.camera);
    return this.raycaster.intersectObjects(objects, recursive);
  }

  raycastFromNDC(ndc, objects) {
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.intersectObjects(objects, true);
  }

  start() {
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      const dt = Math.min(this.clock.getDelta(), 0.08);
      for (const fn of this.updaters) fn(dt);
      this.renderer.render(this.scene, this.camera);
      this._frames += 1;
      this._acc += dt;
      if (this._acc >= 0.5) {
        this.fps = Math.round(this._frames / this._acc);
        this._frames = 0;
        this._acc = 0;
      }
    };
    loop();
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener("resize", this._onResize);
    this.renderer.dispose();
  }
}
