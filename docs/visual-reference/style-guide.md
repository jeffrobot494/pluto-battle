# Observed implementation style

The title faces the mothership’s bow with faceted Pluto behind it. Cobalt cloud bands curl around a dark storm eye below and to the right of the ship. The world has a thin blue limb, blue-green rifts, fine static emerald lightning and a small blue-gray moon. Start flies through the bridge windows to the commander’s forward view. The system map uses the seven authored planet models and the room’s authored arrangement, with the red planet on the commander’s side of the table. The pale ash table model represents Pluto, and two planets serve as background scenery. A small purple mothership floats beside the occupied world. The bridge shows Next site when a planet has multiple missions. Planet names and status appear in the selection cards. In live deployment the dark cockpit frames the battlefield and the landing X. Compact results keep most of the battlefield open, and the capture receipt lists immediate gold currency and hourly contributions over the globe.

This guide describes the captured working tree. Open the linked images; prose and color tokens alone do not establish the look. See [coverage](coverage.md) for scope and [verification](verification.json) for source hashes.

## Characters and equipment

[Plain Plutonian](units/plutonian-rank-01.png) infantry have a short, broad capsule body, tiny block feet, narrow luminous visor and simple rectangular weapon. The canonical body is charcoal `#20242b`; the default opposing capsule is brown `#925b3b`. Default visor colors are lime `#75ff32` and red `#ff352b`. These are miniature aliens, not realistically proportioned marines.

[Rank armor](catalog.md#units) builds gold angular shoulders and increasingly elaborate ornaments around the capsule. It does not replace the body with a humanoid torso. Gold is `#ffb62e`; high ranks include purple cape elements. The renderer uses the shared `soldier-model.ts` and `SoldierPose`; reuse those factories rather than redefining characters. Visor expressions include calm bars, pain chevrons and dead X eyes; not all expressions have dedicated closeups yet.

[Weapons](catalog.md#weapons) remain chunky and economical. The sniper has a distinct black scope/barrel assembly and luminous details. Shotgun and rocket attachments differ in scale/color. Jumpjets mount on the back. The heavy-laser reference is a developer equipment slot, not an Armory purchase claim.

The default brown/red enemy is **not universal in current code**. Actual [biome variants](catalog.md#units), defined by `src/biomes.ts`, are:

| Biome | Body | Visor | Distinguishing form |
| --- | --- | --- | --- |
| Blasted | Mustard `#c99a2e` | Magenta `#ff3de8` | Spiked capsule |
| Canyon | Teal `#23757c` | Amber `#ffb21e` | Broader stocky capsule |
| Snow | Burnt orange `#c4481f` | Cyan `#36f0ff` | Boxy body |
| Jungle | Magenta `#b4416a` | Yellow `#ffe23d` | Capsule with pale claws |
| Countryside | Cream `#eee4cc` | Violet `#a24dff` | Capsule contrasting with grass |

## Worlds, props and vehicles

[Battlefields](catalog.md#battlefieldsterrain) use large faceted cliffs, ramps and rock masses, viewed from an elevated perspective. Ground is textured and colored by height; contact shadows anchor tiny soldiers. Palette and enemy dressing depend on biome, while archetypes control terrain shape. A purple historical screenshot does not establish the correct palette for a countryside level.

[Countryside](battlefields/biomes/countryside.png) combines lime grass, lavender rocks, lilac haze, cream dome buildings and broad low-poly trees. [Jungle](battlefields/biomes/jungle.png) has green ground and alien growth. [Blasted](battlefields/biomes/blasted.png) uses smoky purple land, fungi, remains and craters. [Canyon](battlefields/biomes/canyon.png) and [snow](battlefields/biomes/snow.png) have distinct warm-rock and cold-ice treatments. For authored compositions prefer the [level captures](catalog.md#battlefieldslevels), not a random sandbox scatter.

[Props](catalog.md#battlefieldsstructures) are simple tapered box constructions, not dense realistic military clutter. Shared human cover tends toward gray framing, stone and lime accents; Sectoid cover includes orange/red energy surfaces. The mining kit contains halls, prefab huts, drills, ore heaps, mine shafts and an ore hauler prop. An ore-hauler prop is not a fourth driveable vehicle.

[Vehicles](catalog.md#vehicles) have broad low-poly silhouettes. The truck and articulated two-legged walker use dark charcoal/plum surfaces, light frame parts and faction accents. The construction-yellow dozer is currently a simple four-wheel placeholder with a flat blade and open cab (`src/dozer-model.ts`), not a finished tracked model. Refer to front/rear renders for massing rather than extrapolating a detailed real-world vehicle.

## Ship and interface

The current [title](screens/pluto-loop-title.png) shows the angular mothership in space beneath stacked ivory vector lettering, a green orbital planet emblem and a thin green underline. The approved logo is [font-independent SVG geometry](../../src/assets/plutonian-tactics-logo.svg); its [planet symbol](../../src/assets/planet-symbol.svg) is also available separately. The [main menu](screens/pluto-loop-bridge.png) is inside Command & Control around a bright solar-system hologram, with dark plum structural masses, lime light and gold accents. Campaign planets have independent lime square aimers that stay visible most of the time. The [hangar](screens/squads-selected.png) is sparse, with broad dark surfaces and luminous strips.

The current shared UI is **lime holographic**, not the teal panel scheme in older bridge references. `src/holo-theme.css` defines lime `#b8ff1a`, pale ink `#efffd0`, dim ink `#c3d8a0`, green-black translucent fill `#071003e0`, active fill `#2a4a08`, gold money `#f1cf91` and threat `#ff9a7a`. Panels have fine scanlines, rim glow and restrained flicker/sweep animation; reduced-motion screenshots retain the static texture but do not document animation timing.

The title-screen Start button uses gunmetal lettering styled after the wordmark and a thin green bottom edge that angles up at the ends. Its transparent surface lets the planet and space show through. Menu buttons inside the ship use bold system sans-serif text, uppercase tracking, roughly 48px minimum height, modest 6px corners, bright outlines and dark interiors. Secondary labels and small counters are compact. Battle/sandbox UI has its own density and typography.

Portrait comes first. Desktop menu UI remains a centered portrait column over the wider scene. Squad controls cluster at the bottom with Back at top left and the New squad + at lower right. The current equipment interaction is direct tapping/boxing of recipients; the captured implementation does not offer the old proposed All/Clear percentage workflow. The current deployment squad panel is intentionally hidden in source; older requirements describing its placement are not proof it is visible now.

[Battle Honors](screens/results-honors-before-390.png) sits directly below Victory in live Mission Results. Its compact olive card places the canonical 3D soldier on the left and mission/lifetime kills in separate rows on the right, with health/aim/speed bonuses below. Swipe or drag the model to orbit the camera. Tied honorees share previous/next controls and a count. One bottom action reads Promote while any eligible honoree remains, then Continue (or Accept victory for a finale). Promotion uses a quick crouch and hop, canonical rank armor appearing at takeoff, a soft landing, three staggered gold/lime firework bursts and interpolated stats. The hop and fireworks repeat indefinitely while a promoted honoree is displayed; switching to an unpromoted soldier or leaving results stops them. Revisiting a promoted honoree resumes the loop. Stats and the fanfare run only once per promotion. Reduced motion skips the hop and fireworks. Headline totals and collapsed Credits/Soldiers summaries have no bright borders; the collapsed overview fits even the 320×568 capture. Expanded reports can scroll. Campaign bonuses use the existing progression rules separately. These captures use test-fixture battle outcomes; they are implemented UI, not concept art or hosted-game evidence.

Icons use canonical 20×20 source geometry. Ability icons are colored stroked glyphs; deployment soldier-type icons use filled capsule silhouettes with rank details. Reuse [the exact glyphs](icons/canonical-glyphs.png), not approximations.

Battle Honors displays the soldier's equipped weapon using the squad hangar priority: sniper, shotgun, rocket launcher, then laser rifle (developer heavy laser takes precedence over the basic rifle). Snipers reuse the canonical scope, lenses and laser attachment; unarmed soldiers hold no weapon. The refreshed promotion captures show a sniper at 390px, a laser rifle at 320px and a developer heavy laser at 1280px.

The initial [loading screen](screens/loading.png) uses the same SVG title and placement as the ship title, above its lime loading bar. Production HTML embeds the SVG as a data URL so it appears before JavaScript runs. This capture deliberately disables JavaScript to retain the initial loading state.

## Effects and presentation limits

[Effects](catalog.md#effects) use bright colored projectiles, simple explosion volumes, smoke, beam/pod geometry and readable ground circles. Their appearance depends on simulation time; a pending ring alone does not establish a resolved smoke cloud or blast. Canvas exports show selected frames, not complete animations. Current source governs exact duration, colors and damage feedback.

The library records existing behavior and appearance. It does not approve clipping, small text, a particular frame rate, historical debug UI, or any generated concept as a product requirement.
