# Demo script

Ten minutes on stage, one venue captured the day before, one judge holding a tape measure.

The rule for the whole run: never say a number the app is not showing.

## Before the room opens

1. Build the package: `python -m luna.cli build --video take.webm --out packages/<venue>`.
2. `python -m luna.cli verify packages/<venue>` and keep the output visible in a terminal tab.
3. Open the viewer, run the audit once, open the route panel once, so the first render is warm.
4. Charge the phone, print the audit PDF, and bring a 5 m tape measure.

## The ten minutes

**0:00** "We captured this room yesterday at 09:40. Four minutes of walking, one phone, no 360 rig."

Show the live URL, already loaded, and the header line with the splat count and the scale figure.

**0:45** Open the package panel. Read the pipeline timings and the scale confidence out loud. "Every asset in this package is hashed; here is `luna verify`."

**1:45** Walk the room. Bump into the cabinet on purpose. `3` shows the navmesh, `2` shows the shell. "The collision and the navmesh come from the reconstructed mesh, not from a hand-drawn grid."

**3:00** Press `M`. Pick a door jamb, then the opposite jamb. Read the number with its tolerance.

**3:30** Hand the judge the tape measure. They measure the same opening. The two numbers land within the tolerance printed on screen. Let the silence sit for a second.

This is the beat. Everything before it earns it and everything after it is consequence.

**4:30** Press `A`. The audit lists what fails: the 0.71 m side door, the two 18 cm steps, the 12.9 percent ramp, the 1.95 m soffit. Click one finding: the camera flies to the element and the pin sits on it. "The red pin is on the door it is talking about."

**6:00** Export the report. Show the printed page with clause numbers next to each finding.

**7:00** Press `R`. Route to the server rack as a visitor: 10 metres, path drawn on the floor. Switch to wheelchair: the path changes, or refuses. Read out the policy that decided it.

**8:00** Open the capture copilot on the phone. Show the SOP steps and the live rejection ("motion", "blur") so the audience sees why the take is clean.

**9:00** Close on the honest line: "Two limits. The scale tolerance is what we measured, not what we hope. And AR is not in this build: the button says so."

## Questions the panel will ask

**"Is this just Polycam or Luma?"**
They produce a splat. We produce a splat, a metric structure layer, a collision mesh and an audit that cites clauses. The splat is the least interesting artefact in the package.

**"Where does the structure come from?"**
Planes, openings and object boxes extracted from the fused point cloud. If the extractor misses something, the editor fixes it in under a minute; the geometry is still reconstructed, not modelled.

**"What is your scale error?"**
The number in the header, measured against a reference, with the method in `manifest.scale`. If we did not measure it, the field is empty and the UI says "unreported".

**"What if the capture is bad?"**
The copilot rejects blurry, clipped and smeared frames on the device, and the pipeline refuses to package a twin with too few surviving keyframes. A bad twin is worse than no twin.

**"How is this a business?"**
Accessibility and facility audits are done by hand today, at tens of thousands of rupees per building, and take a week. The twin is the by-product; the audit is the product.

**"Why should this exist next to World Labs Atlas?"**
Atlas imagines what a camera did not see. We measure what it did. For a compliance document, a guessed wall is a liability.

## Failure drills

- If the navmesh fails on stage: switch to `2` (shell) and keep talking. The audit does not need the graph except for reachability.
- If the network drops: the viewer is static, the package is local, the audit runs in the tab.
- If a judge asks for a room that was never captured: say so. Do not demo on a room the package does not contain.
