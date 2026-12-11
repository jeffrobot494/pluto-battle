Robotic Scout Jeep — replacement truck visual

Approved reference: wheel-corrections-v2.png.
Editable source: scout-jeep.blend (active scene: Robotic Scout Jeep.007).
Portable asset: src/assets/scout-jeep.glb (path relative to repository root).
Game geometry: src/assets/scout-jeep.json, loaded by src/truck-model.ts.

Rebuild using Blender's Python runner with scripts/build-scout-jeep.py.
The generator creates a new scene without deleting any existing scene.
Exports use game coordinates +Z forward, Y up, ground at Y=0.
Chassis: 1,912 triangles. Independently aiming laser turret: 240 triangles.
The game keeps two instanced draw calls, live three-person crews, and its
existing simulation seats, collision footprint, weapons, and driving behavior.
Crew visuals are reduced to seated scale with matching visor/weapon attachments.
The game GLB contains no baked crew; the game supplies live capsule soldiers.
The Blender scene includes a separate editable Presentation crew collection.
scout-jeep-crewed.glb is a presentation export with all three soldiers.

scout-jeep-preview.png is the Blender studio render with three soldiers.
scout-jeep-ingame.png and scout-jeep-mobile.png are browser QA captures with
a full live crew; the pause notice alone is hidden for cabin inspection.
Run scripts/scout-jeep-smoke.mjs after building the browser-test fixture.
validation.json records geometry counts and browser errors for that check.

Revision: swept hood/nose and three-panel windshield; roof and rear roof supports removed.
Upper windshield frame clears the forward laser muzzle.

Four raised faceted wheel wells wrap the upper tires with an open lower half and clearance.

Wheel arches refined to three panels each: 0.14 wide, 0.04 radial thickness, tucked inward; short end panels removed.

Armour add-on (Forma): waist-high doors on both cabin sides and side shields
beside the gunner. Source art/robotic-scout-jeep/armor/scout-jeep-armor.forma ->
scout-jeep-armor.glb -> node art/robotic-scout-jeep/armor/build-armor.mjs ->
src/assets/scout-jeep-armor.json, appended to the chassis in src/truck-model.ts
(so a Blender rebuild of scout-jeep.json keeps it). 224 triangles.
Shield tops stay at y .87, under the laser barrel's sweep (bottom ~.90).
