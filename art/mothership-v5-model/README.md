# Mothership v5 (assault base)

Built from mothership v4 (the octopus base, including the armoured citadel another session added).
What changed from v4:

- **Hangars:** the front hangar is much smaller (10 x 3.6 m, centred under the brow), and there is one
  hangar on each side, set at uneven angles (left one forward of centre, right one behind it). Each
  has a dim green bay wall, lime ceiling strips and a bronze frame.
- **Frown:** a brow bar of armour panels across the front of the head, angled down to a point in the
  middle, with a lime slit following the same line and a bronze top edge. The front belt lights
  were removed so it dominates.
- **Rings:** three tilted rings orbit the body (`ship/rings/r1..r3`, radii 40, 46 and 31 m), each
  with armour blocks, bronze plates and four lime pips. `src/mothership-rings.ts` spins each one
  about its own axis while the axis slowly precesses.
- Arms are unchanged from v4, so `src/mothership-arms.ts` animates them as before
  (`mothership-v5-arm-pivots.json` is a copy of v4's).

Files: `mothership-v5.forma` (full source), `mothership-v5.glb`, `gen-arms.py` (arm generator),
`wip-front.png`, `wip-iso.png`, `wip-left.png`.

Animating in three.js:

```js
import { MothershipArms } from '../../src/mothership-arms.ts';
import { MothershipRings } from '../../src/mothership-rings.ts';
const arms = new MothershipArms(gltf.scene), rings = new MothershipRings(gltf.scene);
// every frame:
arms.update(t); rings.update(t);
```
