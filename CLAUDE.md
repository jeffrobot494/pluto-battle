# Notes for AI developers

- Always commit your changes when you finish a piece of work, unless you have a reason not to. Commit only your own changes: other sessions may be editing this repo at the same time, so stage just the files and hunks you wrote.
- Collision questions (sight, firing lanes, projectile flight, movement, blasts, placement) go through `src/world-collision.ts`; never call terrain/cover/vehicle collision backends directly. See [world-collision.md](world-collision.md) for the API, policies and how to add an obstacle type.
- A soldier's appearance (body, rank armour, visor, guns, sniper parts, jumpjet, contact shadow; their materials and colours) is defined once in `src/soldier-model.ts` and placed with `SoldierPose` (`src/soldier-pose.ts`). Every renderer that draws soldiers (battle, corpses, squad hangar) builds from it; never define soldier geometry, materials or colours in a renderer.
- Every sound connects to the shared engine in `src/audio-bus.ts` (`audioBus().effects` for sound effects, `.music` for music); never create an `AudioContext` or connect to `context.destination` yourself. The bus applies mute and the Sound effects slider, so a sound wired elsewhere ignores the player's settings.
- To model a 3D object (ship, vehicle, structure, prop) for the game, follow [art/MODELING.md](art/MODELING.md).
