# Luna

**A measurable indoor twin.** Point a phone at a room, get a walkable 3D twin in metres, then measure it, audit it, and route through it in the browser.

Built for the Techfest IIT Bombay x Juspay **Namma Space** track, where the brief is a spatial engine that turns a smartphone capture into a digital twin with point of interest search and collision-free indoor navigation.

Most entries stop at "a splat you can fly through". Luna's claim is narrower and harder: every number in the viewer is a measurement of the reconstructed geometry, every audit finding points at the element that failed, and the route planner is generated from the same mesh a person would collide with.

---

## What is actually here

| Surface | What it does | Entry point |
| --- | --- | --- |
| **Twin viewer** | Splat, structure and navmesh layers over one metric frame. First-person walking with collision, minimap, command palette. | `index.html` |
| **Measure** | Two picks on the reconstructed surface, returned in metres with the package's scale tolerance. | `M` |
| **Audit** | Door widths, level changes, ramp slopes, headroom, turning circles and route reachability, checked against ADA 2010 or NBC 2016, exported as a printable report. | `A` |
| **Route** | Detour pathfinding on a navmesh generated from the collision mesh at load time, with visitor and wheelchair profiles. | `R` |
| **Capture copilot** | Guided SOP with live blur, exposure and motion rejection, so a bad take never reaches the pipeline. | `capture.html` |
| **Pipeline** | Structure, collision mesh, splat cloud and a checksummed manifest from one command. | `python -m luna.cli` |

Keyboard: `1`/`2`/`3` layers, `M` measure, `A` audit, `R` route, `P` places, `K` palette, `Esc` close.

## Quick start

```bash
npm install
npm run fixture      # builds packages/fixture-studio from the procedural fixture
npm run dev          # http://localhost:5173
```

The fixture package is committed, so `npm run dev` works on a clean checkout without running the pipeline.

```bash
npm test                                                          # 11 node tests
PYTHONPATH=python python3 -m unittest discover -s python/tests    # 8 pipeline tests
npm run build                                                     # static build in dist/
```

## The three representations

A single capture produces four artefacts, and they are deliberately separate:

- **Splats** (`scene.ply`) are what the room *looks* like. Gaussian splats in the standard 3DGS PLY layout, rendered by Spark inside three.js.
- **Structure** (`structure.json`) is what the room *is*: walls with openings, rooms as polygons, objects as boxes with footprints, steps, ramps and soffits. The audit and the search index read this.
- **Collision** (`collision.glb`) is what a body *hits*. A tagged triangle mesh, invisible in the viewer, raycast for picking and shapecast for the walking capsule.
- **NavMesh** is what a body *can walk*. Generated in the browser from the collision mesh, never from the splats, so a change in geometry changes the routes.

Coupling appearance to collision is what makes a walkthrough feel like a video instead of a place. They are kept apart on purpose.

## The audit

Findings are computed from geometry, not read from a form. Each one carries the measured value, the required value, the clause and a position in the twin.

| Rule | ADA 2010 | NBC 2016 |
| --- | --- | --- |
| Door clear width | 0.815 m (404.2.3) | 0.900 m (3.11.2) |
| Corridor width | 0.915 m (403.5.1) | 1.200 m (3.11.3) |
| Level change without ramp | 13 mm (303.2) | 13 mm (3.11.4) |
| Ramp running slope | 1:12 (405.2) | 1:12 (3.11.5) |
| Turning circle | 1.525 m (304.3.1) | 1.500 m (3.11.6) |
| Headroom | 2.03 m (307.2) | 2.10 m (3.11.7) |
| Accessible route to each place | 206.2.1 | 3.11.1 |

Turning space is a grid search for the largest circle that fits inside the room polygon without touching an obstacle. Route reachability is decided by the navigation graph: the planner tries to reach every place with a 0.45 m agent radius, a 5 cm step limit and a 1:12 slope limit, and a failure becomes a critical finding.

The fixture room is authored to fail in specific ways: a 0.71 m side door, two 18 cm steps, a 12.9 percent ramp and a 1.95 m soffit. The audit finds all five, and the tests assert that it does.

## Capture path

The GPU stages are implemented against published, permissively licensed models and are gated behind a CUDA check. If the hardware is missing, the pipeline stops with the exact install command instead of emitting something that looks like a reconstruction.

```
video -> keyframes (ffmpeg, blur-gated)
      -> poses + metric depth (MapAnything, Apache-2.0)
      -> splats (gsplat, Apache-2.0)
      -> collision mesh (TSDF fusion, Open3D)
      -> structure (planes, openings, objects; SpatialLM)
      -> manifest (sha256 per asset, stage timings, scale confidence)
```

`scripts/install_gpu.sh` sets up the extras. See `docs/PIPELINE.md`. The fixture route needs none of it.

## Honest limits

These are stated here because a judge will find them anyway, and because the point of the project is that numbers should survive inspection.

- **The bundled package is a procedural fixture, not a capture.** The manifest sets `provenance.synthetic: true`, the header renders a SYNTHETIC FIXTURE badge, and the overview panel says it in words. It exists so the viewer, the navmesh and the audit can be developed and tested without a GPU.
- **The GPU reconstruction path has not been executed in this repository's CI.** There is no CUDA device on the build machine. The stage code, its guards and the install script are here; the fixture path is the one exercised end to end.
- **Scale confidence is measured, never assumed.** A fixture reports 0. A capture reports the value the pipeline measured; if it did not measure one, the field is `null` and the viewer prints "unreported" rather than a number.
- **AR is not implemented.** The rail button says so. Desktop navigation is the mandatory part of the brief; AR is the bonus, and a stub that pretends otherwise is worse than an honest gap.
- **The fixture splats are low density on purpose.** 100k isotropic gaussians render a room adequately but not beautifully; a trained capture has anisotropic, optimised gaussians. Rendering quality here is a property of the test asset, not of the renderer.

## What changed from round one

Round one shipped a synthetic room with a straight-line "path", a bounding-box clamp labelled as a NavMesh, and benchmark numbers with no artefact behind them. Those assets, the fabricated benchmark table and the old screenshots are gone. This repository now contains one engine, one fixture, one audit, and tests that can be re-run.

## Licences and credits

- three.js (MIT), Spark by World Labs (MIT), recast-navigation-js (MIT), three-mesh-bvh (MIT), Vite (MIT).
- MapAnything (Apache-2.0 code and Apache-2.0 model variant), gsplat (Apache-2.0), Open3D (MIT), ffmpeg (LGPL/GPL depending on build).
- ADA 2010 Standards for Accessible Design, 28 CFR Part 35; National Building Code of India 2016, Part 3, Section 3.11.

Engineered by Athar for Techfest IIT Bombay x Juspay.
