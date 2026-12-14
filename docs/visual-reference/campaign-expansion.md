# Campaign asset expansion

These captures use the standalone browser-test build. The campaign fixture borrows **Editor-Test-11-23** as an opening encounter before Epsilon IV. The victory capture uses seeded casualties. The editor capture shows the unpublished encounter without writing the shipped library.

| Screen | What the capture shows |
| --- | --- |
| [Fleet Hangar](screens/fleet-hangar.png) | The recovered Zenobian light tank after manual deactivation. The operator count follows the active list. |
| [Mission recovery](screens/results-recovered-assets.png) | Compact victory with one Zenobian tank and three sniper rifles recovered. |
| [Editor](screens/editor/campaign-assets.png) | Friendly fleet anchor, tank footprint and facing, sniper rack and editable stock. |

The battle renderer exported each empty hull at two angles on a flat documentation stage. The source GLBs supply the materials and geometry for both game views, including the Terran casemate and the Sectoid's paired barrels.

| Chassis | Renderer views | Authored model |
| --- | --- | --- |
| Zenobian light tank | [Front](vehicles/zenobian-tank-front.png), [rear](vehicles/zenobian-tank-rear.png) | [GLB](../../art/zenobian-tank-model.glb) |
| Sectoid assault tank | [Front](vehicles/sectoid-tank-front.png), [rear](vehicles/sectoid-tank-rear.png) | [GLB](../../art/sectoid-tank-model.glb) |
| Ancient Terran siege tank | [Front](vehicles/terran-tank-front.png), [rear](vehicles/terran-tank-rear.png) | [GLB](../../art/ancient-terran-tank-model.glb) |

Regenerate the bundled geometry with `node --experimental-strip-types scripts/build-tank-models.mjs`. The [capture procedure](capture-procedure.md) lists the renderer and browser checks.
