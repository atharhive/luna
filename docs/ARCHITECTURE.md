# Architecture

Luna keeps four representations of the same room, each with one job. Everything else follows from that separation.

```
capture (phone)         pipeline (GPU or fixture)              browser
-----------------       ---------------------------             --------------------------
SOP copilot   ---->     keyframes                            -> manifest.json (checksums)
  blur gate             poses + metric depth                   structure.json  -> audit, search
  exposure gate         splat cloud        ------------------> scene.ply       -> Spark
  motion gate           collision mesh     ------------------> collision.glb   -> BVH, navmesh
                        structure          ------------------> navmesh (built at load) -> Detour
```

## Layers

### 1. Splats: appearance

`scene.ply`, standard 3DGS layout (`x y z nx ny nz f_dc_0..2 opacity scale_0..2 rot_0..3`), 68 bytes per gaussian. Loaded by Spark, which draws them inside the same three.js scene as everything else. Splats never take part in measurement or collision; they are painted light.

### 2. Structure: semantics

`structure.json` is a small, opinionated building model:

```json
{
  "walls":    [{ "a": [0, 0], "b": [9, 0], "height": 2.9, "thickness": 0.15,
                 "openings": [{ "type": "door", "centre": 2.0, "width": 0.92, "height": 2.1, "sill": 0 }] }],
  "rooms":    [{ "polygon": [[x, z], ...], "ceiling": 2.9, "level": "L0" }],
  "objects":  [{ "box": { "centre": [x, y, z], "size": [w, h, d] }, "footprint": [[x, z], ...] }],
  "steps":    [{ "rise": 0.18, "width": 0.71, "at": [x, y, z] }],
  "ramps":    [{ "rise": 0.18, "run": 1.4, "at": [x, y, z] }],
  "soffits":  [{ "clearance": 1.95, "at": [x, y, z] }],
  "pois":     [{ "name": "Fire extinguisher", "category": "safety", "at": [x, y, z], "aliases": ["fire"] }]
}
```

Walls are centre lines with a thickness and openings measured along the centre line. That is enough to reconstruct geometry for rendering, to build plan-view obstacles for clearance, and to answer "how wide is this door" without guessing.

### 3. Collision: physics

`collision.glb`, one indexed mesh, outward-facing normals, built by the pipeline. three-mesh-bvh builds a bounds tree over it at load. Two consumers:

- the walker, which pushes three spheres (shin, chest, eye) out of the nearest triangle every frame;
- the navmesh generator, which voxelises it.

The mesh is invisible. Picking (measure, route destination) raycasts against it, so the point you click is a point on the reconstruction.

### 4. NavMesh: policy

Built in the browser from the collision mesh with Recast, at 0.06 m voxels. A profile is an accessibility policy expressed as numbers:

| Profile | Agent radius | Step | Slope | Effective clear width |
| --- | --- | --- | --- | --- |
| Visitor | 0.34 m | 18 cm | 45 deg | 0.72 m |
| Wheelchair | 0.45 m | 5 cm | 1:12 | 0.96 m |

Two things worth knowing about the implementation:

- **Cell quantisation rounds up.** `walkableRadius` is `ceil(radius / cell)`, so the effective radius is never smaller than the policy. The wheelchair profile is deliberately 0.96 m clear rather than exactly the 0.915 m ADA minimum, so the planner refuses a gap instead of squeezing through it.
- **The slope policy is enforced on the geometry, not by Recast.** `stripSteepSurfaces` deletes triangles whose normal sits between a wall cutoff and the profile's slope limit before the mesh reaches the generator. Floors and walls survive; ramps steeper than the profile do not. This is explicit because Recast's own slope filter classifies walkability but can still leave a steep face climbable.

## Measurement

Two raycast hits on the collision mesh produce a `measure()` result: distance, horizontal component, vertical component, bearing, and a tolerance. The tolerance is a function of the package's measured scale confidence. If the manifest has no confidence value, the result carries `tolerance: null` and the UI prints "tolerance unreported". A number without a tolerance is a claim, and this project does not ship those.

## Audit

`evaluate(structure, { standard, reachability })` returns findings sorted by severity. Each finding has a rule id, a clause, the measured and required values, and a point in the twin. The viewer draws a pin at that point.

Rules that are pure functions of the structure run in `lib/compliance.js`. Rules that need the navigation graph (can a wheelchair reach this place) are computed in the viewer and passed in, because only the graph knows.

See `docs/AUDIT.md` for the rule list and the geometry each one uses.

## Rendering budget

Spark's own guidance: 1 to 3 million splats on a phone, 1 to 5 million on a desktop. The fixture is 100k. A captured room should target 1.5 to 3 million at half resolution and SPZ compression, which is what the pipeline defaults are set for.

## Failure modes and what the app does

| Failure | Behaviour |
| --- | --- |
| Missing manifest, corrupt asset | Boot screen shows the error and the pipeline command to rebuild. `luna verify` checks every hash. |
| No GPU for capture | Pipeline stops before writing anything, with the install command. |
| Navmesh generation fails | Viewer still loads; route panel reports that the graph is unavailable. |
| No route at a profile | Route panel says so and shows the policy that blocked it. |
| No scale confidence | Measurements print without a tolerance. |
