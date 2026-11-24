# Walker reference rebuild

The original design is copied from `art/combat-expansion-v1/05-heavy-mech.png` in the main repository. The two additional ImageGen views were generated from that concept and the actual gameplay infantry reference, preserving the broad faceted chassis, gold canopy, twin three-slot pods, charcoal/plum armor, tan articulated legs, oversized wedge boots, and lime identification panels. Both generated views show two capsule operators to match the implemented crew requirement.

- `01-original-concept.png`: original concept sheet.
- `02-side.png`: generated side view, used for hull depth, reverse knee stance, joint size, and cannon proportions.
- `03-rear-quarter.png`: generated opposite quarter view, used for shoulder pods, rear faction panel, and leg armor.
- `walker-concept.blend`: editable assembled walker, shared runtime part library, and all three packed reference images.
- `walker-concept.glb`: assembled interchange asset.

`scripts/build-walker-reference-model.py` creates the model in an isolated Blender background process and exports the same mesh data to `src/assets/walker-concept-parts.json`. The game instances seven shared mesh families and articulates the legs from its authoritative foot positions. Hull, foot, cannon, and joint dimensions are shared with collision queries in `src/vehicle-types.ts`.

The original sheet depicts one pilot; the runtime continues to use two crew as requested. ImageGen outputs are design references, not screenshots of the implementation. Actual game previews are under `artifacts/walker-reference-v2-*.png`.
