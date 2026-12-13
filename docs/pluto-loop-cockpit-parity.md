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
| **Supplies** button (bottom right) | After the first launch, when anything purchasable is unlocked | The battle's own purchase rail (`UpgradeMenu`), exactly as in a plan-deployed battle |
| **Plan deployment instead** (battle menu) | Before the first launch | The placement deploy screen for this mission (same options, saved plan, purchases), nothing spent |

## Inventory

| Interaction (plan deployment today) | Cockpit status | Path |
| --- | --- | --- |
| Place infantry anywhere outside enemy clearance (tap groups, zones, counts) | Adapted | X + LAUNCH; landing spot search with spacing (`hatch-targeting.ts`) |
| Choose the soldier type to deploy (rifle / sniper / rocket buttons) | Adapted | Arms, keyed by deploy category; pre-equipped carriers keep their arm without an unlock |
| Equip a weapon on placed soldiers before battle (sniper, rocket, shotgun) | Adapted for arm types; shotgun via Supplies | A sniper/rocket arm buys the weapon per jump (price shown first, stream stops at a price change); Supplies rail equips fielded soldiers in battle |
| Gear (jumpjets) on soldiers | Supported | Supplies rail, on fielded soldiers |
| Abilities queued before battle (plasma, smoke, teleport beam, drop pod) | Supported in battle | Supplies rail after the first launch (same costs, cooldowns, pause planning); pre-battle queueing: Plan deployment instead |
| Buy a vehicle (truck, walker, dozer) | Supported in battle | Supplies rail (crew drawn from the field, as in any battle) |
| Owned vehicles with assigned crews (walkers, trucks) deploy at the start | **Not adapted** in the cockpit | Plan deployment instead. In a cockpit battle they stay owned with crews untouched (`deployHatch`), never lost |
| Squads: squad zones and Go orders (saved plans with `squadId`) | **Not adapted** in the cockpit | Plan deployment instead. Squad records and membership are untouched by cockpit battles |
| Squads panel on the deploy screen | Hidden in plan deployment too (`mission-deploy.ts`: "coming back in a different spot") | n/a |
| Saved deployment plans (`savePlan`, legacy saves) | Kept, readable | Plan deployment instead uses the saved plan; cockpit never writes it |
| Pre-battle purchase refunds on leaving | Kept | Leaving before the first launch spends nothing; plan path unchanged |
| Retreat after the battle starts | Kept | Starts at the first accepted launch; warning counts field and airborne |
| Control styles (tap-to-hold, tap-to-scale, just-tap) for purchases | Kept | Apply to the Supplies rail |
| Replays, explicit spawns, editor playtests, sandbox | Unchanged | Never use the cockpit |

## Recommendations for release

1. Owned crewed vehicles and squad Go orders are the two features only the planning screen offers. A player who owns a
   walker should see why it is not in the cockpit: the menu note says so; an in-cockpit vehicle arm or a vehicle tile that
   deploys owned vehicles free would close the gap.
2. Pre-battle ability queueing has no cockpit equivalent (abilities wait for the first launch). Judge in playtest whether
   that matters; the clock is stopped until then, so nothing is lost by waiting.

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
`streamed`), `stream` (`on` true at the second jump of a hold, false on stop), `landing` (running count), `denied`
(reason). `BattleOptions`: `onReady` (first whole frame), `onTargetSet` (first X), `onStarted` (first accepted launch),
`onLoadFailed(reason)`.
