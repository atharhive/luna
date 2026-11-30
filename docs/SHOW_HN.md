# Show HN draft

**Title**

`Show HN: Luna - a measurable indoor twin from a phone walkthrough`

**Body**

Most phone-to-3D demos stop at a Gaussian splat you can fly through. The splat tells you what a
room looks like; it does not tell you that the door is 0.71 m wide, or that the ramp is too
steep, or whether a wheelchair can reach the far room.

Luna keeps four representations of the same capture, deliberately separate:

- splats, for appearance, rendered with Spark in three.js;
- structure, a small building model of walls, openings, rooms, objects, steps, ramps and soffits;
- a collision mesh, which is what the body hits;
- a navmesh, generated in the browser from the collision mesh, never from the splats.

Measurements and the accessibility audit read the structure layer. The route planner reads the
navmesh. Neither reads the splats, so a geometry change changes the routes.

The audit checks door clear width, level changes, ramp slope, headroom, turning circles and
route reachability against ADA 2010 and NBC 2016, and every finding carries the measured value,
the required value, the clause and a position in the twin. The fixture room is authored to fail:
a 0.71 m door, two 18 cm steps, a 12.9 percent ramp and a 1.95 m soffit. It finds all five.

The honest part: the bundled package is a procedural fixture, not a capture. The manifest marks
it synthetic and the UI says so. The GPU reconstruction path (MapAnything, gsplat, Open3D,
SpatialLM) is implemented and gated behind a CUDA check, but it has not run in CI because the
build machine has no GPU. AR is not implemented. The first bundle is about 1.16 MB gzipped.

19 tests run on every push: 11 Node tests over units, measurement, compliance and routing, and 8
Python tests over the fixture, writers and manifest tamper detection.

Live: https://atharhive.github.io/luna/
Source: https://github.com/atharhive/luna

Happy to answer questions about the navmesh generation, the audit rules, or the manifest design.
