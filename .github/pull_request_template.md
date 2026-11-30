## What changed

<!-- One paragraph, plain English. Why this change, not only what it does. -->

## Evidence

<!-- The command you ran and its result. A test that failed before and passes after. -->

```text

```

## Areas

- [ ] viewer and interaction (`src/`)
- [ ] measurement, clearance or compliance
- [ ] navmesh or routing
- [ ] capture copilot
- [ ] pipeline, writers or manifest (`python/luna/`)
- [ ] documentation only

## Checks

- [ ] `npm test` passes for viewer or engine changes
- [ ] `PYTHONPATH=python python3 -m unittest discover -s python/tests` passes for pipeline changes
- [ ] `npm run build` succeeds
- [ ] Any audit finding I claim carries its measured value and clause
- [ ] No emojis and no em dashes in code, tests, documentation or commit messages
- [ ] I did not commit a capture, a private venue or a large binary that is not a fixture
