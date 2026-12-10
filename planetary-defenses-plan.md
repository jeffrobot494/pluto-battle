# Planetary defenses plan

Some missions on a planet hold a **planetary defense**: a sensor jammer, an orbital defense cannon, a fuel refinery, a heavy weapons works or the main barracks. While a defense stands, it handicaps the player on **every unwon mission of that planet**. Winning its mission destroys it, and the handicap ends across the planet.

The aim is twofold:

- **Verisimilitude.** The Plutonians are breaking a planet's defenses, not clearing a list of maps.
- **A strategic choice.** Missions on a planet can already be played in any order (`campaign-progress.ts`), but the only question today is "which can I beat now?". Defenses add a second question: "which one opens the rest up?"

The battle itself does not change. The defense's mission is still "defeat every enemy", and the defense is a label on the mission. An on-map landmark is optional and comes later (phase 4).

## What exists today (relevant findings)

- **Campaign progress is derived, not stored per effect.** `CampaignSave.progress[campaignId].won` lists won levels; `isWon()` answers per mission. Whether a defense is down can be derived from that, so **no save-format change is needed**.
- **Missions are launched in one place.** `FrontendController.launchMission()` (frontend-controller.ts) resolves the level and builds `rules`, passing `playerMission(level, campaign)` to the session. The mode (`'simulate' | 'live'`) is chosen there too. Every effect can hook in at this point.
- **Replays store the level they were played on.** `MissionReplayHeader.level` records it. A level transformed by defenses is recorded as played, so replays stay correct with no extra work.
- **Enemy composition is plain data.** Each `EnemyGroup` has a `count`, `trucks` %, `walkers` % and `equipment.rocket` %. Every rocket group in the library also has `rifle: 100`, so removing rockets never leaves anyone unarmed.
- **Deployment already has a "restricted to areas" path.** For `fixed` and `choice` levels, `deploymentNodes()` filters `freeSpawnNodes()` with an `allowed(x, z, region)` callback limited to circles around preset starts. Restricted landing can reuse that callback on a free level without changing the terrain. (Switching `spawnMode` would change the terrain, because `levelTerrain()` clears cover around preset starts and its cache key includes `spawnMode`/`zones`.)
- **All 9 campaign levels use `spawnMode: 'free'`**, so none has authored restricted zones yet.
- **The simulation can already cast abilities for the Sectoids** (`ability` commands take a team mask), but nothing on the enemy side ever decides to cast. Enemy command abilities would be a new AI feature, not a flag.
- **There is no destructible building**, and the cover kit has no structure piece.

## One system, not several

Use **one small system** with a fixed, code-defined set of defense kinds. Each kind declares one effect from a closed list. Do not build a general modifier/rule engine: five kinds don't justify one, and a closed list keeps the UI text, tests and balance readable.

The effects fall into two groups, which hook in at two points:

| Group | Hook | Kinds |
| --- | --- | --- |
| **Level transforms**: change the battle's data | `defendedLevel(level, active, settings): Level`, a pure function applied before `playerMission()` | orbital cannon, fuel refinery, heavy weapons works, main barracks |
| **Access rules**: change what the player may do | `missionAccess(active): { simulate: boolean }` | sensor jammer |

Because the transformed level is just a `Level`, deployment, the battle, replays, the mission-details panel (enemy count) and the publication check all see the defended version without knowing defenses exist.

## The five defenses

| Kind (id) | Name shown | While it stands | Implementation |
| --- | --- | --- | --- |
| `jammer` | Sensor jammer | **No simulations** on this planet: no intel. | `missionAccess` → `simulate: false`. The Simulate button is disabled with "No intel · Sensor jammer active". `openMission('simulate')`, `retryMission` and the simulated-results path throw. Recommended: the mission details also show **Enemies: Unknown** and hide the level map. |
| `cannon` | Orbital defense cannon | **Restricted landing**: soldiers deploy only inside the level's authored landing zones. | New `Level.landing?: LandingZone[]` (1–3 circles: centre in percent, radius in world units). The deploy-node filter becomes the same kind of `allowed` callback used for preset starts. The deploy screen draws the landing circles and shows "Orbital cannon active · landing restricted". Soldiers who don't fit stay in reserve, as they do today. |
| `refinery` | Fuel refinery | Enemies field **trucks and walkers**. | When destroyed, each group gets `trucks = 0, walkers = 0`. |
| `armory` | Heavy weapons works | Enemies carry **rocket launchers**. | When destroyed, each group gets `equipment.rocket = 0` (rifles stay). |
| `barracks` | Main barracks | **Full garrisons.** | When destroyed, each group's `count = max(1, round(count × (1 − reduction)))`. `reduction` is tunable, default 50%. |

Note the polarity: the jammer and the cannon *take something away from the player* while they stand. The other three *give the enemy something* until they're destroyed. In code, every kind is just "active → apply handicap". The level as authored is the **defended** version, and a destroyed defense strips something from it. The only exception is the cannon, which *adds* restriction to an otherwise free level.

**A defense applies to its own mission too**: the jammer's mission can't be simulated, the barracks mission is at full strength, and so on. That matches the fiction and makes the defense missions the hard first step.

### Tuning

Add `defenses?: { barracksReduction: number }` (percent, 0–90, default 50) to `GameSettings`, editable on the editor's Game Settings screen and saved in `content/game-settings.json`. If more magnitudes need tuning later (for example "refinery halves trucks instead of removing them"), they go in the same block.

### Balance side effects to watch

- Fewer enemies means fewer kill credits (`ENEMY_REWARD` = 4 each). After a barracks falls, a 400-enemy level pays up to 800 cr less in kills. Leave this alone at first and watch it in playtests.
- A restricted landing zone sends more of the army to reserve. Reinforcement drops become more valuable. Recommendation: **reinforcement pods ignore the cannon**, so reserves still have a way in.

## Data model

```ts
// src/planetary-defenses.ts (new)
export const DEFENSE_KINDS = ['jammer', 'cannon', 'refinery', 'armory', 'barracks'] as const;
export type DefenseKind = typeof DEFENSE_KINDS[number];
export interface Defense { kind: DefenseKind; levelId: string }
export const DEFENSES: Record<DefenseKind, { name: string; standing: string; destroyed: string }>; // UI text

// content.ts
interface Campaign { /* … */ defenses?: Defense[] }          // per planet: a level can sit in several campaigns
interface Level    { /* … */ landing?: LandingZone[] }       // used only while a cannon stands
export interface LandingZone { x: number; z: number; radius: number }
```

Validation (`parseLibrary`):

- Each kind appears at most once per campaign.
- `levelId` belongs to that campaign.
- At most one defense per level (keeps the mission card simple; easy to relax).
- Landing zones: 1–3 circles, centres 3–97, radius 3–40.

Publication (`publicationIssue`):

- If the campaign has a cannon, every **other** level in it must have landing zones, each with legal deployment ground. The cannon's own level needs them too.
- Run the existing per-level checks on the defended level as well as the plain one.

Derived state (only reads progress through `isWon`):

```ts
activeDefenses(save, campaign): Defense[]       // defenses whose level is not yet won
defenseOn(campaign, levelId): Defense | undefined
defendedLevel(level, active, settings): Level  // pure; never mutates the library level
missionAccess(active): { simulate: boolean }
```

## UI

- **Planet (mission list) screen**: a "Planetary defenses" strip listing each defense with its status (Active / Destroyed) and a one-line effect, for example "Orbital cannon · Active · landing restricted on all missions".
- **Mission card/details**: missions holding a defense get a target tag ("Target: Sensor jammer"). The details list the active defenses that affect this mission. The enemy count and map come from the defended level.
- **Launch buttons**: Simulate is disabled while the jammer stands, with the reason shown on the button (in both the ship menu and the plain-button menu).
- **Deploy screen**: draws the landing circles in a friendly colour while the cannon stands, with a short status line. The existing red enemy clearance circles stay as they are.
- **Live results after a win**: a "Defense destroyed" block, for example "Sensor jammer destroyed: simulations are now available on Zenobia IV."
- **Campaign (planet select)**: optionally a small defenses count on the planet card ("3 defenses").

## Level editor

- **Campaign screen** gets a "Planetary defenses" section: one row per kind, each with a dropdown of the campaign's levels (or "None").
- **Level screen** gets a "Landing zones" section: place, move, resize and delete up to three circles. It reuses the existing spawn/zone handles and has a **Suggest** button. The suggestion picks the largest clear circle of legal deployment ground **farthest from the enemy groups**, using the same `freeSpawnNodes` query. A "Preview with cannon active" toggle restricts **Test level** deployment to those zones.

### Can landing zones be picked automatically? Yes.

I ran a quick scan of the 9 campaign levels, counting legal free-deployment nodes (one soldier each) inside a radius-8 circle:

| Level | Best radius-8 circle on the player's side |
| --- | --- |
| Zenobia Landing | ~440 soldiers |
| The Cliffs of Zenobia | ~470 |
| Zoro Canyon Crossing | ~480 |
| Zenobia's Last Stand | ~400 |
| Sectoid Prime I / II / Alpha | ~400 / ~420 / ~430 |
| Epsilon IV | ~360 |
| Ancient Jericho | its enemies hold the bottom edge, so its zone goes at the top; an "away from enemies" rule finds it, but a "bottom half" rule would not |

So the Suggest button can propose a good zone, and I can then check each one in the editor (screenshots), move it to sensible ground (a plateau, a canyon mouth, the old default spawn at 50,72) and save. It only needs doing for levels in campaigns that get a cannon.

## Suggested first content (to adjust)

A defense only matters on a planet with at least two missions.

- **Epsilon IV** (difficulty 1, one mission): none.
- **Zenobia IV** (difficulty 2, four missions): **Sensor jammer on Zenobia Landing** (25 enemies). It teaches the idea cheaply: win the smallest fight blind, and the other three can be simulated.
- **Sectoid Prime** (difficulty 3, three missions): **Fuel refinery on Sectoid Prime I** and **Heavy weapons works on Sectoid Prime II**. Alpha, with its many truck and rocket groups, is the payoff for taking them first.
- **Ancient Terra** (difficulty 4, one mission): needs more missions before defenses mean anything. That's the natural home for the cannon and the barracks.

## Phases

1. **Core and the three composition defenses plus the jammer.**
   - Add `planetary-defenses.ts`, the `Campaign.defenses` data and validation, `defendedLevel` (refinery, armory, barracks) and `missionAccess` (jammer).
   - Wire them into `launchMission`, the mission menus and the publication check.
   - Add `GameSettings.defenses`, the editor campaign section, the planet-screen strip, the mission tags and the disabled Simulate button.
2. **Orbital cannon.**
   - Add `Level.landing`, the deploy-node restriction, landing circles on the deploy screen and the publication checks.
   - Add editor landing zones with Suggest and the cannon preview.
   - Author zones on the levels that need them.
3. **Feedback.** Add the "Defense destroyed" results block, a defenses count on planet cards, and analytics (`active_defenses` in the mission context; a `defense_destroyed` event).
4. **Optional landmark.** Add a decorative structure model for each defense, placed on its mission's map, modelled per `art/MODELING.md`. If it has collision, it goes through `world-collision.ts`. This is purely visual; the mission rules don't change.

**Later: enemy command uplink.** First build enemy ability use: an AI that decides when Sectoids cast smoke, plasma or reinforcements. The simulation side already supports their casts. Then a sixth kind ("Command uplink: enemies use command abilities") slots into this system as one more access/transform rule. That's a separate project and should go through the soldier-ai workflow.

## Tests

- **`tests/planetary-defenses.test.ts`:**
  - Each transform does what it says and leaves the library level untouched.
  - The barracks rounding and minimum of 1 work.
  - `activeDefenses` follows `isWon`.
  - Validation rejects duplicate kinds, foreign levels and two defenses on one level.
- **Controller tests:** simulate is refused while the jammer stands and allowed after its mission is won. A live launch passes the defended level, which also checks the replay header.
- **Mission tests:** with the cannon active, deployment nodes lie only inside landing circles, and the terrain is identical with or without the cannon.
- **Publication:** a campaign with a cannon and a level without landing zones is not publishable.
- **Browser:** update `test:frontend:browser` and `test:campaign:browser` fixtures for the disabled Simulate button and the defenses strip.

## Open questions

1. **Jammer:** besides blocking Simulate, should it also hide the enemy count and level map in mission details? (Recommended: yes, it sells "the planet is dark".)
2. **Barracks:** is 50% the right default? Is losing kill credits along with the enemies acceptable?
3. **Cannon:** should reinforcement drops ignore it? (Recommended: yes.)
4. **One defense per mission**, or allow stacking (for example jammer and cannon in one fortress level)?
5. **Copy:** names and fiction for each defense. The ids above are placeholders for the UI text.
