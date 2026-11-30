# Launch handoff

What is done in the repository, and the few steps only the owner can do. No issues were opened
for this launch; the existing good-first-issue items and open pull requests were left untouched.

## Done in the tree

- Hero banner and 1280x640 social card drawn from the app's own palette (near-black `#080a0c`,
  panel `#0e1216`, teal `#35d3a4`, amber `#f2b455`), with a floor plan, a dashed route and the
  planted 0.71 m door failure. SVG and PNG in `assets/images/`.
- README restructured: one-line description, one-command install, live demo, honest badges,
  measured claims, the audit table, documentation hub and deep detail under `<details>` drawers.
  The existing architecture, pipeline and demo documents are linked, not replaced.
- `CONTRIBUTING.md` rewritten with the real gates (11 Node tests, 8 Python tests, build), commit
  conventions, the fixture invariants and the 24-hour response SLA.
- `SECURITY.md` with private reporting and a scope that includes malicious packages.
- `CODE_OF_CONDUCT.md`, issue chooser and pull request template.
- `.github/workflows/ci.yml`: `npm ci`, `npm test`, `npm run build`, and the Python pipeline
  suite. Both jobs are green:
  <https://github.com/atharhive/luna/actions/workflows/ci.yml>.
- Repository description, homepage, topics and Discussions, verified through the API.
- Release `v1.1.1` with the banner and social card attached.

## Owner steps

1. **Social preview.** GitHub has no API for it. Open
   <https://github.com/atharhive/luna/settings>, scroll to Social preview, upload
   `assets/images/social-preview.png` (1280x640).
2. **Pin the repository** on the profile next to the other Namma Space work.
3. **Redeploy the Pages build.** Pages serves the committed `gh-pages` branch, so the social
   metadata added to `index.html` reaches the live demo only after the next build is published:
   `npm run build`, then publish `dist/` to `gh-pages`. The viewer itself does not change.
4. **Optional: a demo video.** The ten-minute script in `docs/DEMO.md` is the spine. A 90 second
   cut of the tape-measure beat (pick a jamb, measure, compare) is the strongest asset. Attach it
   to the release and add it under the hero image.
5. **Optional: split the bundle.** The viewer ships about 1.16 MB gzipped in one chunk. Manual
   chunks or a dynamic import for the viewer would fix it, and is the largest remaining
   engineering item before a public post.

## Facts to keep straight in public

- The bundled package is a procedural fixture, not a capture. The manifest and the UI both say so.
- The GPU reconstruction path is implemented and gated, but has not run in CI.
- Tests are 11 Node and 8 Python, all passing; the build is verified.
- AR is not implemented, and the button says so.
- MIT Licence.
