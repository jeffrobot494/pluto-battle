# Battlefield biomes, today's build (Mon Dec 7)

Goal: The game has three biomes with their own colour palettes: purple blasted land, red canyon (Grand Canyon style) and snow. They look too plain, and the enemies look the same everywhere (brown capsules with red visors). Give each biome its own cover props (so each plays a little differently), its own enemy look, and a sky/background. If there's time, add a fourth, green jungle biome. Everything must be driven by the biome config so levels pick it up automatically. No AI, objective or level-layout changes.

Timebox: 10:45 to 2:00, HARD STOP at 2:00. Each step can ship on its own, so commit after every step. At 2:00, whatever is committed and working ships; anything half-done is reverted.

## Where things plug in (Step 0 notes)

- **Biome config:** `src/biomes.ts` (`BIOMES`). A level picks one with `Level.biome` (`content/library.json`, validated in `src/content.ts`); with none, `ARCHETYPE_BIOME` maps its terrain archetype (ice → snow; canyon, mesas, badlands, valley, escarpment → red canyon; the rest → purple). Palettes stay on the archetypes (`src/terrain-archetypes.ts`); a biome may override one (the jungle does).
- **Applied in:** `levelTerrain` (`src/mission.ts`) sets `terrain.biome`, the palette override and the biome's prop kinds. The sandbox takes `?biome=<id>` (`src/main.ts`).
- **Cover props:** prop shapes are `coverPieces` in `src/cover.ts` (tapered boxes; the same pieces drive collision, cover anchors and the merged render in `src/cover-renderer.ts`). Biome kinds are `BIOME_COVER_KINDS`; the scatter in `prepareTerrain` (`src/navigation.ts`) adds a biome's `cover` list to the shared kinds. Maps without biome props draw the same random stream as before.
- **Smoke Screen:** a zone in `AbilityZones` (`src/abilities.ts`), resolved and applied in `BattleSimulation.updateAbilities`/`markZone` (`src/simulation.ts`), drawn by `src/ability-renderer.ts`. Smoking craters add the same smoke zones from the simulation on a timer from the biome config.
- **Enemy look:** `src/soldier-model.ts` (colours, body shapes, claws), chosen per biome via `Biome.enemy` and drawn in `src/renderer.ts` (team 1 bodies get their own instanced batch when the shape differs). Hitboxes and stats are untouched.
- **Sky:** the battle camera sees the background around the map and the backdrop rocks, never a sky dome, so a biome sets a screen gradient and fog colour (`Biome.sky`), applied in `Renderer.buildWorld`.

## Step 0: save this plan and look around (10 min max)
- Save this plan as BATTLEFIELD-PLAN.md at the repo root and commit only that file.
- Find where the biomes are defined (palettes, ground, lighting, background), how a level picks its biome, how the existing cover props are procedurally placed, how the Smoke Screen command ability works, and how enemy meshes/materials (including their rifle) are built. Write a few lines in the plan saying where per-biome props, enemy looks and sky settings plug in.
- Keep the existing palettes. No full audit. Start building.

## Step 1: biome-specific cover props (aim to finish by ~12:15)
- Each biome adds its own props to the list of cover props that are procedurally placed in its levels, alongside the existing shared cover props.
- Props don't need to match existing cover prop shapes or sizes; varied shapes are the point. Each gets collision that fits its shape and works as cover with the existing cover rules.
- Props by biome:
  - Snow (Hoth-like): small outposts/structures half-buried in the snow (e.g. a radio outpost); a big ice crystal; strange natural ice formations made of a repeating geometric pattern that looks like nothing on Earth.
  - Red canyon: a crashed spaceship, half-buried; tall rock pillars/hoodoos; an abandoned mining rig; big bleached creature bones half-sunk in the sand.
  - Purple blasted land: a smoking, flaming crater ringed with fire (see below); twisted fungal spires; the shell of a huge dead alien creature. No crystals in this biome.
- Smoking crater mechanic: the crater periodically spawns the existing Smoke Screen effect over itself (reuse the Smoke Screen ability's code and visuals, no new smoke system). Units can't see or shoot through it, same as the ability. Pick a period that feels fair (e.g. smoke for several seconds every ~20–30 s) and keep it in the biome config so it's easy to tune.
- Build fast: simple low-poly or procedural shapes in code, matching each biome's palette and the game's flat-shaded style. Do NOT model props one by one in Forma.
- Keep props off spawn points. Watch phone frame rate: modest counts, merge or instance meshes.
- Order if time runs short: one or two props per biome first (crashed ship, buried outpost, smoking crater), then the rest.
- Checkpoint: every mission loads with its biome's props, units path and take cover normally, the crater smoke works. Commit, rebuild the phone link.

## Step 2: enemy look per biome (aim for ~12:45)
- Enemies get a per-biome colour palette and a slightly different simple shape, set in the biome config.
- Colours: match or complement the biome's palette, but enemies must still stand out clearly against the ground and props, and stay easy to tell apart from the player's units. Keep a bright visor/accent so they read at a glance.
- Shapes (keep them simple, low-poly, performant; slight changes in size and shape):
  - Snow: boxy/square bodies instead of capsules.
  - Purple blasted land: capsules with a spike on the head.
  - Red canyon: a slightly stockier, broader capsule (or similar small tweak).
- Visual only: keep each enemy's hitbox, collision and stats the same, so balance doesn't change.
- Checkpoint: commit, rebuild.

## Step 3: sky or background per biome (aim for ~1:15)
- First check what the gameplay camera actually sees. If the sky/horizon is barely visible from the RTS camera, use a per-biome background/horizon gradient plus fog colour instead of a full skybox. Don't build what players won't see.
- If a skybox is visible: a simple one per biome, gradient or generated image (Pixmith is available), matching its palette.
- Checkpoint: commit, rebuild.

## Step 4: green jungle biome (only if steps 1–3 are done; first thing cut at 2:00)
- A fourth biome, mainly a palette swap: a green alien jungle palette, plugged into the same biome config as the others.
- Cover props: giant alien trees and big mushroom clusters, as ordinary cover props (not walkable, no elevation changes).
- Enemies: green-biome palette, plus long clawed hands wrapped around their rifle, so their long clawed fingers are visible. Simple low-poly claws, visual only, same hitbox and stats.
- Use it for at least one existing planet/mission (wherever biomes are assigned now, e.g. by editing that level's data). Don't create new campaigns.
- Checkpoint: commit, rebuild.

## Step 5: ground textures (only if there's time; skip if behind)
- A subtle ground texture or pattern per biome, on top of the existing palette. A generated tileable texture via Pixmith is fine.
- If it looks off or costs performance, drop it.

## Level/campaign editor (applies to every step)
- Everything above must live in the biome config, so any level set to a biome gets that biome's props, enemy look, sky and (if done) ground texture, wherever the level was made.
- Note: the editor was branched off into a standalone app and may be far behind master. A separate read-only audit is checking it (EDITOR-AUDIT.md). Do NOT work on the editor or merge its branch. If the in-repo game code has a biome list/enum that the editor or level data uses, add the green biome there so it can be selected; otherwise just report where it would go.
- Existing levels keep their current biome and must still load and play.

## Not in this build
Weather effects, walkable elevation/mushroom platforms/vine bridges, enemy tactics/AI or stat changes, new objectives or capturable structures, level layout changes, editor rework.

## Done when
- All three existing biomes have their own cover props, enemy look and sky/background (green biome if it made it).
- The smoking crater periodically creates a working smoke screen.
- Units still path and take cover normally; enemies are easy to spot; no new console errors.
- Phone frame rate no worse than before.
- Everything committed and the phone link rebuilt by 2:00.
