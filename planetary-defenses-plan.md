# Planetary defenses plan

Some missions on a planet hold a **planetary defense**: a sensor jammer, an orbital defense cannon, a fuel refinery, a heavy weapons works, the main barracks or a cyber attack dome. While a defense stands, it handicaps the player on **every unwon mission of that planet**. Winning its mission destroys it, and the handicap ends across the planet.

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

## One campaign per level (prerequisite)

A defense is part of a level: the level's map will eventually show the Veil Array or the Forgeworks (phase 4), and the editor has to know which objects to place. So **defenses are stored on the level**, and for that to make sense **a level may belong to at most one campaign**. Otherwise one level could hold the Veil Array on one planet and nothing on another.

Today no level is shared: each of the 9 campaign levels belongs to exactly one campaign, and 5 levels (Crater Field, Broken Ridge, Landing Zone, High Ground, Editor-Test-11-23) belong to none. Nothing is shared, so the existing content needs no migration. The rule only has to be enforced from now on.

Changes:

- **Library validation** (`parseLibrary` in `content.ts`): reject a library in which any level id appears in two campaigns' `levels`. The game and the editor both refuse to load such a library, so it can't slip into a build. `npm test` already checks that the bundled library parses.
- **Editor, Campaign screen:** the "Level to add" list (`editor/views.ts`, `available`) offers only levels that are in **no** campaign. Today it offers every level not already in *this* campaign. To reuse a level's ground on another planet, add a **Duplicate level** action on the Level screen (new id, name "… copy", same terrain, groups and cover, no defenses), then add the copy.
- **Editor, Level screen:** show which campaign the level belongs to ("In campaign: Sectoid Prime", or "Not in a campaign"), so the defenses section has context.
- **Helper:** `campaignOf(library, levelId): Campaign | undefined` in `content.ts`, used by the editor and the defense code.
- **Mission references:** `MissionRef` keeps both `campaignId` and `levelId`. Saves, replays and analytics already use that shape, so changing it would only churn the code. Update the comment in `campaign-progress.ts` that says a level may appear in several campaigns.
- **Tests:** parsing rejects a level in two campaigns; the editor's add list excludes levels owned by another campaign; Duplicate level produces a valid, unassigned copy.

## One system, not several

Use **one small system** with a fixed, code-defined set of defense kinds. Each kind declares one effect from a closed list. Do not build a general modifier/rule engine: six kinds don't justify one, and a closed list keeps the UI text, tests and balance readable.

The effects fall into two groups, which hook in at two points:

| Group | Hook | Kinds |
| --- | --- | --- |
| **Level transforms**: change the battle's data | `defendedLevel(level, active, settings): Level`, a pure function applied before `playerMission()` | orbital cannon, fuel refinery, heavy weapons works, main barracks |
| **Access rules**: change what the player may do | `missionAccess(active): { simulate: boolean; abilities: boolean }` | sensor jammer, cyber attack dome |

Because the transformed level is just a `Level`, deployment, the battle, replays, the mission-details panel (enemy count) and the publication check all see the defended version without knowing defenses exist.

## The six defenses

| Kind (id) | In-game name | Fiction | While it stands | Implementation |
| --- | --- | --- | --- | --- |
| `jammer` | **Veil Array** (sensor jammer) | A ring of pylons that blankets the planet in static. Fleet scanners see nothing. | **No simulations** on this planet. | `missionAccess` → `simulate: false`. The Simulate button is disabled with "No intel · Veil Array active". `openMission('simulate')`, `retryMission` and the simulated-results path throw. Mission details stay as they are: the deploy screen already shows enemy placement and numbers. |
| `cannon` | **Skyfall Battery** (orbital defense cannon) | A ground-to-orbit gun that tracks every lander. Dropships can only come down in the few corridors it can't cover. | **Restricted landing**: soldiers deploy only inside the level's authored landing zones. | New `Level.landing?: LandingZone[]` (1–3 circles: centre in percent, radius in world units). The deploy-node filter becomes the same kind of `allowed` callback used for preset starts. The deploy screen draws the landing circles and shows "Skyfall Battery active · landing restricted". Soldiers who don't fit stay in reserve, as they do today. **Reinforcement drop pods ignore it.** |
| `refinery` | **Black Well Refinery** (fuel refinery) | Deep wells and cracking towers that fuel every Sectoid vehicle on the planet. | Enemies field **trucks and walkers**. | When destroyed, each group gets `trucks = 0, walkers = 0`. |
| `armory` | **Forgeworks** (heavy weapons works) | The foundry where the garrison's rocket launchers and warheads are made. | Enemies carry **rocket launchers**. | When destroyed, each group gets `equipment.rocket = 0` (rifles stay). |
| `barracks` | **Hive Barracks** (main barracks) | The planet's troop hatcheries and staging halls. | **Full garrisons.** | When destroyed, each group's `count = max(1, round(count × (1 − reduction)))`. `reduction` is tunable, default **50%**. |
| `dome` | **Cyber Attack Dome** | A dome of signal-warfare emitters that hacks the fleet's command uplink. Orbital fire, smoke canisters, the beam and drop pods all stay grounded. | **No command abilities**: plasma bombardment, smokescreen, teleportation beam and reinforcements are offline. | `missionAccess` → `abilities: false`. `launchMission` removes the ability ids from `rules.unlocks`. That one list already gates the battle's ability rail, the deploy-screen ability queue (`deploy-orders.ts`) and `MissionAttempt.status`, so nothing else needs a separate check. In the mission UI the ability tiles show **"Offline · Cyber Attack Dome"** instead of being hidden as locked items are today (`upgrade-menu.ts` gets a second disabled reason). |

Note the polarity: the jammer, the cannon and the dome *take something away from the player* while they stand. The other three *give the enemy something* until they're destroyed. In code, every kind is just "active → apply handicap". The level as authored is the **defended** version, and a destroyed defense strips something from it. The only exception is the cannon, which *adds* restriction to an otherwise free level.

**A defense applies to its own mission too**: the jammer's mission can't be simulated, the barracks mission is at full strength, and so on. That matches the fiction and makes the defense missions the hard first step.

**Defenses stack.** One mission can hold several, for example a fortress level holding both the Veil Array and the Skyfall Battery; winning it destroys all of them at once. Some pairs are deliberately harsh:

- **Skyfall Battery and Cyber Attack Dome:** landing is restricted *and* the drop pods that would normally bypass the cannon are grounded, so the reserve can't reach the field at all. Use this only on late, hard planets.
- **Veil Array and Cyber Attack Dome:** you can't rehearse, and you have no abilities to recover with.

### Tuning

Add `defenses?: { barracksReduction: number }` (percent, 0–90, default 50; agreed) to `GameSettings`, editable on the editor's Game Settings screen and saved in `content/game-settings.json`. If more magnitudes need tuning later (for example "refinery halves trucks instead of removing them"), they go in the same block.

### Balance side effects to watch

- Fewer enemies means fewer kill credits (`ENEMY_REWARD` = 4 each). After a barracks falls, a 400-enemy level pays up to 800 cr less in kills. Leave this alone at first and watch it in playtests.
- A restricted landing zone sends more of the army to reserve, so reinforcement drops become more valuable. Pods ignore the cannon, so reserves still have a way in unless the dome is also up.
- The dome only matters to players who have bought command abilities in the Armory. Early on it may barely register. That's fine, but it argues for placing it on later planets.

## Data model

```ts
// src/planetary-defenses.ts (new)
export const DEFENSE_KINDS = ['jammer', 'cannon', 'refinery', 'armory', 'barracks', 'dome'] as const;
export type DefenseKind = typeof DEFENSE_KINDS[number];
export interface Defense { kind: DefenseKind; levelId: string } // derived from the campaign's levels, not stored
export const DEFENSES: Record<DefenseKind, { name: string; role: string; fiction: string; standing: string; destroyed: string }>; // UI text, from the table above

// content.ts
interface Level {
  /* … */
  defenses?: LevelDefense[];      // the defenses this mission holds; a level belongs to at most one campaign
  landing?: LandingZone[];        // used only while a Skyfall Battery stands on the level's planet
}
export interface LevelDefense { kind: DefenseKind; site?: Position } // `site`: where the phase-4 landmark stands (percent); optional until then
export interface LandingZone { x: number; z: number; radius: number }
```

Validation (`parseLibrary`):

- A level appears in at most one campaign (see above).
- A level lists each kind at most once, and may hold several kinds.
- Within a campaign, each kind appears on at most one of its levels.
- A level outside any campaign may keep its defenses; they have no effect until the level joins a campaign. When it joins one, the editor warns if that would put a kind on the planet twice.
- Landing zones: 1–3 circles, centres 3–97, radius 3–40.

Publication (`publicationIssue`):

- If the campaign has a cannon, every **other** level in it must have landing zones, each with legal deployment ground. The cannon's own level needs them too.
- Run the existing per-level checks on the defended level as well as the plain one.

Derived state (only reads progress through `isWon`):

```ts
campaignDefenses(library, campaign): Defense[]  // every defense on the campaign's levels
activeDefenses(save, library, campaign): Defense[] // those whose level is not yet won
defendedLevel(level, active, settings): Level  // pure; never mutates the library level
missionAccess(active): { simulate: boolean; abilities: boolean }
```

## Introducing defenses to the player

Planetary Defenses (PD for short in code comments and this plan; always spelled out in the game) first appear in the **third campaign, Sectoid Prime**, and only **one** appears there: the **Hive Barracks on Sectoid Prime II**. Epsilon IV and Zenobia IV have none. Later planets add more.

Why this works as an introduction:

- Sectoid Prime II (206 enemies) is the planet's hard middle mission, so its own garrison is at full strength. Winning it roughly halves Sectoid Prime I (100 → 51) and Sectoid Prime Alpha (209 → 106); groups round separately.
- The barracks is the easiest defense to read: one number on every mission changes.
- The authored counts stay as they are. Today's balance is the "defenses standing" case; a player who takes the barracks first gets an easier planet.

### The four places a player sees it

1. **Campaign (planet) card.** Under the equipment reward, one line: **"Planetary Defenses active"** followed by a row of icons, one per defense still standing on that planet. When the last one falls, the line goes away. Locked planets show it too, so the player sees it coming.
2. **Mission list row.** A mission that holds a defense shows that defense's icon in its row, just before the READY / COMPLETED status. Once the mission is won, the icon is dimmed (or struck through) to read as destroyed.
3. **Preview pane, mission holding a defense.** A **"Planetary Defense"** block names the target with its icon and building picture: "**Hive Barracks** · Win this mission to destroy it. Enemy soldiers are halved on every Sectoid Prime mission."
4. **Preview pane, every affected mission (including the one holding it).** One **red** line per active defense that changes this mission, each with that defense's icon on its left, for example **"Enemy soldiers DOUBLED by Planetary Defenses"**. The Enemies figure above it is the defended count (206 on Sectoid Prime II), so the number and the line agree.

A one-time hint (the existing `hints.ts` system) fires the first time the player opens a planet with defenses: "Planetary Defenses strengthen the enemy across this planet. Win the marked mission to destroy one."

### Red-line copy

A line appears only if the defense actually changes this mission (compare the plain and defended level). Wording is "<effect> by Planetary Defenses":

| Kind | Red line |
| --- | --- |
| jammer | Simulations BLOCKED by Planetary Defenses |
| cannon | Landing RESTRICTED by Planetary Defenses |
| refinery | Enemy trucks and walkers FUELED by Planetary Defenses |
| armory | Enemy rocket launchers SUPPLIED by Planetary Defenses |
| barracks | Enemy soldiers DOUBLED by Planetary Defenses |
| dome | Command abilities OFFLINE due to Planetary Defenses |

The barracks word comes from the tuning: a 50% reduction reads **DOUBLED** (×2). Any other value prints the factor, for example "×1.7" for a 40% reduction, so the text never lies.

### Icons

Every kind gets its own icon, as an inline SVG next to the existing ones (`iconSvg`, as the credits icon is drawn), in a new `src/planetary-defense-icons.ts`. Red on a dark badge, readable at 16–20 px. The generated sheet `art/planetary-defenses-concept/pd-icons.png` is the design reference; the SVGs are drawn by hand from it.

### Mockups and building concepts

`art/planetary-defenses-concept/` holds the concept art made for this plan:

- `pd-icons.png`: the six icons.
- `pd-1-veil-array.png` … `pd-6-cyber-attack-dome.png`: one building per kind, the reference for the phase 4 models (one model per kind, reused on every planet).
- `mockup-campaign-sectoid.png`: the Sectoid Prime planet card with the defenses line.
- `mockup-missions-sp2-selected.png` and `mockup-missions-sp1-selected.png`: the Sectoid Prime mission screen with the barracks mission selected, and with an affected mission selected.
- `reference/`: captures of the current screens the mockups were edited from.

These are concepts, not screenshots of a built feature.

## UI (other screens)

- **Launch buttons**: Simulate is disabled while the Veil Array stands, with the reason shown on the button (in both the ship menu and the plain-button menu).
- **Battle and deploy screens**: while the dome stands, the ability tiles show "Offline · Cyber Attack Dome".
- **Deploy screen**: draws the landing circles in a friendly colour while the cannon stands, with a short status line. The existing red enemy clearance circles stay as they are.
- **Live results after a win**: a "Defense destroyed" block with the defense's icon, for example "Hive Barracks destroyed: enemy soldiers halved on Sectoid Prime." A win that destroys several defenses lists each one.

## Level editor

- **Level screen** gets a "Planetary defenses" section with one checkbox per kind. Tick it to add that defense to the level, untick it to remove it, then **Save**, which writes `content/library.json` as usual. Kinds already held by another level in the same campaign are disabled, with that level's name shown ("on Sectoid Prime I"). In phase 4 each ticked defense also gets a site marker to place on the map.
- **Campaign screen** shows a read-only summary of the planet's defenses: which level holds each one. Each name links to that level.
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

## First content

- **Epsilon IV** (difficulty 1) and **Zenobia IV** (difficulty 2): none.
- **Sectoid Prime** (difficulty 3): **Hive Barracks on Sectoid Prime II** only. This is where the player meets Planetary Defenses.
- **Later planets**: more defenses as difficulty rises. Ancient Terra needs more missions first. Good next candidates are the Black Well Refinery and the Forgeworks (Sectoid Prime Alpha's truck and rocket groups show what they would do) and then the Veil Array, the Skyfall Battery and the Cyber Attack Dome.

## Phases

1. **Core, the three composition defenses, the jammer and the dome.**
   - Add `planetary-defenses.ts`, the `Level.defenses` data and validation, `defendedLevel` (refinery, armory, barracks) and `missionAccess` (jammer, dome).
   - Do the one-campaign-per-level change first (validation, editor add list, Duplicate level, `campaignOf`).
   - Wire defenses into `launchMission`, the mission menus and the publication check.
   - Add `GameSettings.defenses`, the editor's Level-screen defenses section and Campaign-screen summary, the defense icons, the planet-card line, the mission-row icons, the preview-pane target block and red lines, the first-time hint, the disabled Simulate button and the "Offline" ability tiles.
   - Put the Hive Barracks on Sectoid Prime II.
2. **Orbital cannon.**
   - Add `Level.landing`, the deploy-node restriction, landing circles on the deploy screen and the publication checks.
   - Add editor landing zones with Suggest and the cannon preview.
   - Author zones on the levels that need them.
3. **Feedback.** Add the "Defense destroyed" results block and analytics (`active_defenses` in the mission context; a `defense_destroyed` event).
4. **Optional landmark.** Add a decorative structure model for each defense, placed on its mission's map, modelled per `art/MODELING.md`. If it has collision, it goes through `world-collision.ts`. This is purely visual; the mission rules don't change.

**Later: enemy command uplink.** First build enemy ability use: an AI that decides when Sectoids cast smoke, plasma or reinforcements. The simulation side already supports their casts. Then a seventh kind ("Command uplink: enemies use command abilities") slots into this system as one more access/transform rule. That's a separate project and should go through the soldier-ai workflow.

## Tests

- **`tests/planetary-defenses.test.ts`:**
  - Each transform does what it says and leaves the library level untouched.
  - The barracks rounding and minimum of 1 work.
  - `activeDefenses` follows `isWon`.
  - Validation rejects a level in two campaigns, a kind listed twice on one level, and a kind on two levels of one campaign. Stacked defenses on one level apply together.
- **Controller tests:** simulate is refused while the jammer stands and allowed after its mission is won. While the dome stands, `rules.unlocks` holds no ability ids, and casts and deploy-screen ability orders are refused. A live launch passes the defended level, which also checks the replay header.
- **Mission tests:** with the cannon active, deployment nodes lie only inside landing circles, and the terrain is identical with or without the cannon.
- **Publication:** a campaign with a cannon and a level without landing zones is not publishable.
- **Browser:** update `test:frontend:browser` and `test:campaign:browser` fixtures for the disabled Simulate button and the defenses strip.

## Decisions (Dec 9)

1. **Jammer** blocks Simulate only. Mission details and the deploy screen keep showing enemy placement and numbers.
2. **Barracks** reduction starts at 50%, tunable in Game Settings.
3. **Reinforcement pods ignore the cannon.**
4. **Defenses may stack** on one mission.
5. **Names and fiction** as in the table above (Veil Array, Skyfall Battery, Black Well Refinery, Forgeworks, Hive Barracks, Cyber Attack Dome).
6. **Cyber Attack Dome** added: no player command abilities while it stands.
7. **Defenses live on the level**, and a level belongs to at most one campaign.
8. **Introduction**: Planetary Defenses first appear on Sectoid Prime, with one defense, the Hive Barracks on Sectoid Prime II.
9. **Every kind has its own icon.** Missions holding a defense show it in their row and a target block in the preview.
10. **Affected missions show a red line** per defense, with its icon, e.g. "Enemy soldiers DOUBLED by Planetary Defenses".
11. **The planet card shows "Planetary Defenses active"** with a row of icons for the defenses still standing.
