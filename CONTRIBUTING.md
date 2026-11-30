# Contributing to Luna

Luna is a measurable twin, and the same standard applies to changes: every number in the viewer
should come from geometry, and every claim in a pull request should come from a command.

## Set up

```bash
git clone https://github.com/<you>/luna.git
cd luna
npm install
npm run dev            # http://localhost:5173
```

The fixture package is committed, so the viewer runs without a GPU or the reconstruction
pipeline. The Python pipeline uses only the standard library on the fixture path:

```bash
PYTHONPATH=python python3 -m unittest discover -s python/tests -v
```

Node 22 or newer. The optional GPU stages need CUDA, PyTorch, Open3D and a machine that is not
the one CI runs on; `scripts/install_gpu.sh` sets them up.

## What to run before opening a pull request

| Change | Gate |
|---|---|
| Viewer, measurements, audit or routing (`src/`) | `npm test` and `npm run build` |
| Fixture, writers or manifest (`python/`) | `PYTHONPATH=python python3 -m unittest discover -s python/tests -v` |
| Both | both of the above |
| Documentation only | check every command and link you touched |

`npm test` runs 11 Node tests over units, measurement, clearance, compliance, search and
scenario reachability. The Python suite runs 8 tests over the geometry, the GLB and PLY writers
and manifest verification, including tamper detection.

## Ground rules

- Findings are computed from `structure.json`, never read from a form. A rule that needs a
  constant belongs in the standard table, with its clause.
- Splats are appearance only. Nothing measured, walked or audited may read `scene.ply`.
- The navmesh is generated from `collision.glb`, not from the splats, so a geometry change
  changes the route.
- The fixture must keep failing in the ways it is authored to fail: a 0.71 m side door, two
  18 cm steps, a 12.9 percent ramp and a 1.95 m soffit. Tests assert all five findings.
- Plain English, no emojis, no em dashes. Use a comma, a colon or a hyphen.

## Commits and pull requests

- One concern per pull request.
- Title: `type(scope): what changed`, imperative, with types `feat`, `fix`, `perf`, `docs`,
  `test`, `build`, `refactor` and scopes `viewer`, `engine`, `capture`, `pipeline`, `docs`,
  `ci`.
- Say why in the message, not only what.
- Include the command and result for anything you claim about accuracy, performance or
  accessibility.
- Sign commits if you can (`git commit -S`).

## Review

The maintainer answers every issue and pull request within **24 hours**, usually sooner. That
is a first-response promise, not a merge promise.

## Security

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).

## Conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Licence

By contributing you agree that your contribution is licensed under the MIT Licence, the same as
the repository.
