# Handoff: command ability keys on the cockpit console

## Goal

In cockpit (hatch) battles the player has no way to cast command abilities: `src/mission-battle.ts` hides the
purchase rail in hatch mode (`menu.element.hidden = !!player || hatchMode`) and hands every canvas tap to the cockpit
(`if (hatchMode) { ... hatch?.tap(x, y); return; }`). Add three physical ability keys to the cockpit console, to the
right of LAUNCH, and make them work in battle: **Plasma**, **Smoke** and **Beam** (teleport). Drop pod
(`reinforce`) is deliberately left out.

## Target look (approved mockups)

- Idle: `art/command-ability-buttons-mockup/cockpit-console-3buttons.png`
- Selected (Smoke shown): `art/command-ability-buttons-mockup/cockpit-console-3buttons-selected-purple.png`

What the user approved:
- Three chunky faceted plum/charcoal keycaps, each recessed in its own bevelled socket on the console's sloped
  carrier, on a riveted bronze base plate. They are ship hardware, part of the console, **not** flat UI overlaid on the
  screen (an earlier HUD-style attempt was rejected for exactly that).
- Each key face carries its ability icon as a glowing emissive inlay in the ability's colour. Use the icon paths and
  colours from `src/upgrades.ts` (`plasma` #8dff6a, `smoke` #b9b4c4, `teleport` #7af0ff); the mockups simplified them
  slightly, the code's icons win.
- **No text** on the keys or plates.
- **Selected key:** sinks slightly into its socket and glows bright electric **purple** (about #c45cff, hot
  white-lavender centre), its icon goes bright white-lavender, and purple light spills on the base and console around
  it. Purple, not lime, so the lime Plasma key still reads as selected and stays distinct from the lime LAUNCH.
- LAUNCH stays exactly as it is.

## The model (use the Sculta MCP)

The cockpit is `art/plutonian-dropship-pieces/mouth-cockpit/`. Read its `STATE.md` and `art/MODELING.md` (sections 1,
2 and 7) first; follow them, including the shared-session rules (never reset the Sculta session, `dropmouth_` part
prefix, the `.forma` files are the source of truth, export with full Windows paths, GLB is Y-up).

Useful facts already in place:
- `details.forma` builds four keycaps on a tilted carrier: `launch` plus `machine_gun`, `sniper`, `rocket` on the
  right. The three right-hand keys are **hidden by the game** (`OLD_KEYS` in `src/hatch-scene.ts`) since the cannon
  arms now choose soldier type. Repurpose those three sockets/caps for the abilities rather than adding new geometry
  elsewhere; enlarge or reshape them toward the mockup (bigger caps, each in its own bevelled socket, bronze riveted
  base plate) as long as they stay on the carrier and inside the console.
- `key-layout.json` holds each key's footprint, carrier origin and tilt (0.672 rad); `key-faces.mjs` paints the key
  legends from the `src/upgrades.ts` icon paths; `assemble.mjs` applies legends and pivots and writes
  `mouth-cockpit.glb` plus segment GLBs. Rename the keys to `plasma`, `smoke`, `teleport` (node names the game looks
  up) through `details.forma`, `key-layout.json`, `key-faces.mjs` and `assemble.mjs`.
- Each key must remain its own node with its own pivot so the game can sink it and give it its own material, as it
  already does for `launch`.

Steps:
1. Edit `details.forma` for the new caps, sockets and base plates; evaluate it (and `shell.forma` if the console
   surface needs new socket cuts) in Sculta; export the changed parts into `forma-exports/`.
2. Update `key-layout.json` and `key-faces.mjs` (icon inlays in the ability colours, no labels), run
   `node assemble.mjs`, then `node render.mjs` and `node make-viewer.mjs`.
3. Compare `previews/pilot.png` against the idle mockup at the fixed pilot camera, and post the preview paths to the
   user as you go (forward slashes). Iterate on the smallest change that answers the difference.
4. Update `STATE.md` (key names, what changed).

## The game (`src/hatch-scene.ts`, `src/hatch-deploy.ts`, `src/mission-battle.ts`)

- `hatch-scene.ts`: stop hiding the right-hand keys; find the three ability keys by node name, give each its own
  material clone (like `launch`), and add per-key state: **available** (unlocked and affordable, normal glow),
  **unavailable** (locked, cooling down or not affordable: dimmed), **selected** (sunk by `KEY_TRAVEL` along the
  carrier normal, purple emissive glow; add a small purple point light or emissive halo on the base if the material
  alone does not read like the mockup), **pressed**. Add hit testing for the keys like `buzzerSpot()` / the arm picks,
  computed from the drawn pose (see the "Moving X" notes in `docs/pluto-loop-cockpit-parity.md`: `prepare()` before the
  draw, `place()` after).
- `hatch-deploy.ts` / `mission-battle.ts`: a tap on an ability key selects that ability (tap again to deselect); while
  one is selected, a tap on the ground through the glazing casts it there through the existing ability path (the same
  `menu.selected` / aim / `orders` / credit charging the placement screen uses), not a new one. Casting must keep the
  rules that exist: cost per area from tuning, cooldowns, `castRadius` (plasma's fixed circle). Decide with the user
  whether the cockpit uses a fixed default radius or a hold-to-size gesture; a fixed radius per tap is the simplest
  first cut. After a cast, deselect and go back to soldier targeting (the X). Selecting an ability must not move the
  landing X or fire LAUNCH.
- Only abilities the player owns/unlocked should be live; locked keys stay dark (check how the placement rail decides
  this and reuse it). Show cooldown, for example by the key's glow refilling, if it is cheap to do.
- Dispatch `cockpit` events for ability select/cast/denied alongside the existing ones, and give the key presses a
  sound through `audioBus()` (see CLAUDE.md), reusing the LAUNCH key's latch sound if suitable.
- Update `docs/pluto-loop-cockpit-parity.md`: abilities move from "Not in the cockpit" to adapted (drop pod still
  plan-only).

## Verify

- `npx tsc --noEmit` and the existing tests (`tests/cockpit-input.test.ts` and the ability tests); add tests for
  key hit testing and ability selection/cast in the cockpit.
- Run a cockpit mission (`?ramp` in dev) and screenshot: idle keys, a selected key, a cast of each ability, a locked
  or unaffordable key. Check 9:16 and a wider desktop window (the side bays) so the keys stay on screen.
- Commit only your own files (other sessions edit this repo at the same time).
