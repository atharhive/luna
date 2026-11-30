# Audit rules

Every rule is computed from `structure.json`. Nothing is read from a form, nothing is assumed because a room "looks accessible".

## Output shape

```json
{
  "id": "door.clear-width:d-side",
  "rule": "door.clear-width",
  "standard": "ADA-2010",
  "clause": "404.2.3",
  "severity": "critical",
  "measured": 0.71,
  "required": 0.815,
  "unit": "m",
  "at": [5.6, 1.05, 2.4],
  "element": { "kind": "door", "id": "d-side", "label": "side" },
  "detail": "side clears 0.710 m. Accessible route requires 0.815 m."
}
```

Severity is derived from the shortfall, not hand-assigned: more than 12 percent out of tolerance is `critical`, any shortfall is `major`, a pass that is worth surfacing is `minor`. Rules with a maximum (level change, ramp slope) invert the comparison.

## Door clear width

`door.clear-width`, clause 404.2.3 / 3.11.2.

Source: every `openings[]` entry with `type: "door"`. Measured: `opening.width`. Reported at the door's position on the wall centre line, at 1.05 m above the sill.

## Level change

`step.level-change`, clause 303.2 / 3.11.4.

Source: `steps[]`. Measured: `step.rise`. Any unramped rise above 13 mm fails. A step beside a compliant ramp still fails on its own, because the rule is about the edge, not the route.

## Ramp slope

`ramp.slope`, clause 405.2 / 3.11.5.

Source: `ramps[]`. Measured: `rise / run`. Reported with the run length in the detail string so the fix is obvious ("18 cm over 1.40 m" means lengthen the run to 2.16 m).

## Headroom

`ceiling.headroom`, clause 307.2 / 3.11.7.

Source: `soffits[]`. Measured: `clearance`. A soffit is any horizontal obstruction below the ceiling: a beam, a duct, a stair underside. The navmesh uses the same number as its `walkableHeight`, so the planner and the audit agree about which floor is usable.

## Turning space

`space.turning-circle`, clause 304.3.1 / 3.11.6.

Method: grid search at 0.15 m over the room's bounding box. A candidate point must be inside the room polygon, at least `radius` from every obstacle footprint and every room edge. The best candidate wins; if its clearance is below the required radius, the finding reports the largest circle actually available.

This is the rule that catches "the room is big enough but the furniture is not".

## Route reachability

`route.reachable`, clause 206.2.1 / 3.11.1.

Method: build the navmesh for the accessible profile, then ask Detour for a path from the main entrance to every place in the structure. Three outcomes:

- path found and the destination snaps within 1.6 m: reachable;
- path found but the destination is further than 1.6 m from the walkable surface: unreachable, reported with the distance;
- no path at all: unreachable, reported with the policy that blocked it.

The 1.6 m tolerance exists because place markers sit inside furniture. A desk is a place you walk to, not a place you stand on.

## What the audit does not claim

- It is not a certified accessibility inspection. It reports geometry against published thresholds and cites the clause.
- It does not check slip resistance, handrails, signage, door force, or anything that needs a physical test.
- It cannot see what the capture did not see. A wall that was never photographed is not audited; the viewer shows the capture coverage separately.
