# Cockpit (hatch deployment) · feature parity audit and notes

Package C of `docs/Plutonian-Tactics-Implementation-Plan-12-13.md` (§5 C1.5). Live campaign missions deploy from the
dropship cockpit (`deployment: 'hatch'`). This is every squad, vehicle, ability and purchase interaction the placement
deploy screen (`deployment: 'plan'`, `src/mission-deploy.ts`, `src/deploy-orders.ts`) and the running battle offer today,
and where each lives in the cockpit flow. Nothing is spent, stripped or stranded: anything the cockpit does not adapt yet
stays reachable through **Plan deployment instead** (battle menu, before the first launch), which mounts the same mission
on the placement screen with nothing spent.

## Paths

| Path | When | What it gives |
| --- | --- | --- |
| Cockpit arms + LAUNCH | Always | Infantry by type (rifle, sniper, rocket), one per press or a held stream, bought weapons charged per jump |
| **Plan deployment instead** (battle menu) | Before the first launch | The placement deploy screen for this mission (same options, saved plan, purchases), nothing spent |

## Inventory

| Interaction (plan deployment today) | Cockpit status | Path |
| --- | --- | --- |
| Place infantry anywhere outside enemy clearance (tap groups, zones, counts) | Adapted | X + LAUNCH; landing spot search with spacing (`hatch-targeting.ts`) |
| Choose the soldier type to deploy (rifle / sniper / rocket buttons) | Adapted | Arms, keyed by deploy category; pre-equipped carriers keep their arm without an unlock |
| Equip a weapon on placed soldiers before battle (sniper, rocket, shotgun) | Adapted for arm types | A sniper/rocket arm buys the weapon per jump (price shown first, stream stops at a price change); shotgun: Plan deployment instead |
| Gear (jumpjets) on soldiers | **Not in the cockpit** | Plan deployment instead |
| Abilities in battle (plasma, smoke, teleport beam) | Adapted | Console ability keys right of LAUNCH (`cockpit-abilities.ts`): tap a key to select (again to deselect; number keys 5–7 too, Escape puts it down), tap ground through the glazing to cast with the quick-tap radius (plasma's fixed circle) through `MissionAttempt.issue`: cost by area, cooldowns and unlocks as in battle. A key is hidden (its socket left empty, no tap area, number key ignored) until the player buys the ability in the Armory; cooling or unaffordable keys stay dark (cooldown refills the glow). Never moves the X or launches; casting needs the clock running (first launch) |
| Abilities queued before battle; drop pod | **Not in the cockpit** | Plan deployment instead (drop pod stays plan-only) |
| Buy a vehicle (truck, walker, dozer) | **Not in the cockpit** | Plan deployment instead |
| Owned vehicles with assigned crews (walkers, trucks) deploy at the start | **Not adapted** in the cockpit | Plan deployment instead. In a cockpit battle they stay owned with crews untouched (`deployHatch`), never lost |
| Squads: squad zones and Go orders (saved plans with `squadId`) | **Not adapted** in the cockpit | Plan deployment instead. Squad records and membership are untouched by cockpit battles |
| Squads panel on the deploy screen | Hidden in plan deployment too (`mission-deploy.ts`: "coming back in a different spot") | n/a |
| Saved deployment plans (`savePlan`, legacy saves) | Kept, readable | Plan deployment instead uses the saved plan; cockpit never writes it |
| Pre-battle purchase refunds on leaving | Kept | Leaving before the first launch spends nothing; plan path unchanged |
| Retreat after the battle starts | Kept | Starts at the first accepted launch; warning counts field and airborne |
| Control styles (tap-to-hold, tap-to-scale, just-tap) for purchases | Plan deployment only | The cockpit has no purchase rail |
| Replays, explicit spawns, editor playtests, sandbox | Unchanged | Never use the cockpit |

## Recommendations for release

1. Owned crewed vehicles and squad Go orders are the two features only the planning screen offers. A player who owns a
   walker should see why it is not in the cockpit: the menu note says so; an in-cockpit vehicle arm or a vehicle tile that
   deploys owned vehicles free would close the gap.
2. Pre-battle ability queueing has no cockpit equivalent (the ability keys work once the first launch starts the clock).
   Judge in playtest whether that matters; the clock is stopped until then, so nothing is lost by waiting.
3. Cockpit abilities cast at a fixed radius per tap (the player's just-tap settings). A hold-to-size gesture is possible
   later if fixed sizes feel limiting. The keys draw small on phones (about 35 px); their tap areas are at least 48 px
   tall and meet at the midpoints between keys. Check: `node scripts/cockpit-abilities-check.mjs` (dev server).

## Moving X (§5 C2): cause and measurement

**Reproduced first** with `scripts/cockpit-x-check.mjs` (true multi-pointer CDP touch sequences, per-frame trace of
pointer ids, accepted taps, anchor writes, drawn X centre vs an independent projection of the anchor through the camera
that drew the frame).

- No sequence produced a tap or an anchor write (pinch in both lift orders, twist plus zoom, two-finger pan, two pinches,
  cancel, panning away). The touch sequence was not the fault in emulation.
- The X was drawn with the previous frame's camera: `hatch.frame` placed it before `renderer.update` flew the ship camera.
  Error before the fix (baseline `bcded10`, `?ramp`): one-finger drag 1.39 px, pinch out 10.9 px, pinch in 16.7 px,
  twist + zoom 23.8 px, two-finger pan 47.5 px, two pinches 21.4 px, cancelled pinch 28.7 px, pan away 50.6 px, even a
  plain new tap 3.8 px (the ship still settling).
- **Fix:** `prepare()` before the draw, `place()` after it (X, arm hit regions, LAUNCH all from the drawn pose); one frozen
  world anchor per accepted ground tap; X hidden offscreen and behind the cockpit or terrain. Input hardening: multi-touch
  owns the gesture until every pointer lifts; resets on blur, menu, pause, resize and presses elsewhere.
- **After:** 0.00 px maximum error on every frame of every sequence, zero anchor writes during gestures, a deliberate tap
  writes once. Unit tests: `tests/cockpit-input.test.ts`. Real-phone confirmation is still outstanding.

## Cockpit events (sound and analytics hooks)

The battle root (`#battle-app`) dispatches a bubbling `cockpit` DOM event whose `detail` is a `CockpitEvent`
(`src/hatch-deploy.ts`): `select` (arm chosen), `target` (X set; `first`), `launch` (`first`, `category`, `price`,
`streamed`), `stream` (`on` true at the second jump of a hold, false on stop), `landing` (running count), `ability`
(an ability key selected or deselected: `ability`, `selected`), `cast` (`ability`, `price`, `point`), `denied` (reason;
`ability` when an ability key or cast was refused). `BattleOptions`: `onReady` (first whole frame), `onTargetSet` (first X), `onStarted` (first accepted launch),
`onLoadFailed(reason)`.

## Cockpit and gate sound

Run `node scripts/cockpit-sound-check.mjs` in this Git checkout to generate `mix-baseline.wav`, `mix-A.wav` and
`mix-B.wav` in `artifacts/pluto-loop/cockpit/`. Baseline reads the pre-mix audio sources from `ae25dd4`. Each
seven-second trial uses Chromium OfflineAudioContext at 24 kHz, a fixed noise seed, mono output and equal gain.
The sequence includes idle, 85% thrust at 1 s, selection at 2.5 s, target at 2.8 s, launch at 3.1 s, a crowded
stream from 3.6 s, landings from 4.2 s and an isolated gate trip at 5.6 s. The baseline lacks selection, target,
landing and gate cues. These clips isolate the ship from battle audio and music.

| Mix | Hover RMS | Thrust RMS | Launch RMS | Stream RMS | Peak |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | .063 | .285 | .118 | .063 | .659 |
| A, selected | .091 | .304 | .095 | .090 | .710 |
| B | .075 | .290 | .078 | .076 | .671 |

Use A provisionally for the stronger idle and faster response to movement. It replaces the sustained buzzer with a
short mechanical latch on a successful press. B reduces that latch and gives the falling departure tone more space.
The 80 ms departure and 150 ms landing limits coalesced six simultaneous requests per launch throughout the test.
All 25 sources in each trial had stop calls, including the two engine loops. Mute and zero effects volume created
no new voices. The game keeps its existing effects bus and independent music level.

This measures the isolated waveform and source scheduling only. Human comparison on speakers/headphones,
masking against combat, results transitions on real devices and playback inside Run remain unverified.
