# Security policy

Luna runs in the browser and reads packages produced by the pipeline, including packages a user
did not author. A malicious `structure.json`, `collision.glb` or manifest is in scope.

## Supported versions

Only `main` is supported. There are no maintained release branches.

## Report a vulnerability

Use GitHub's private vulnerability reporting:
<https://github.com/atharhive/luna/security/advisories/new>

Do not open a public issue, a discussion or a pull request that demonstrates the problem.

Include, as far as you can:

- the affected surface (viewer, capture copilot, pipeline, manifest verification, a writer);
- the commit you tested, and the browser and version for viewer issues;
- the smallest package or input that shows the problem, attached rather than described;
- what an attacker gains, for example script execution from a crafted manifest, a measurement
  that reports a false pass, a route through a wall, or a file written outside the output
  directory.

## What to expect

- Acknowledgement within **24 hours**, including weekends.
- An initial assessment within 3 working days, and a fix or mitigation plan for confirmed
  issues as fast as severity requires.
- Credit in the advisory if you want it, and a copy of the fix before publication.

## Scope

In scope: `src/` (viewer, measurement, audit, routing), `python/luna/` (fixture, writers,
manifest), `capture.html` and `src/capture.js`, the build and the service worker if one is
added.

Out of scope: findings that require a compromised browser or operating system, rendering
artefacts caused by the low-density synthetic fixture, and reports from an automated scanner
without a demonstrated effect.

## Known limitations, stated plainly

- The bundled package is a procedural fixture, not a capture. Its manifest says
  `provenance.synthetic: true` and the viewer shows a SYNTHETIC FIXTURE badge.
- The GPU reconstruction path has not run in CI. There is no CUDA device on the build machine.
- AR is not implemented. The rail button says so.
- The viewer bundle is large (about 1.16 MB gzipped) because three.js, Spark and Recast ship
  together. It is a first-load cost, not a security property, but it is stated here rather than
  hidden.
