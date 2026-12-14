# Campaign Expansion — Strategic Asset Capture, Recovery & Deployment

## 1. Objective and scope

Make battles more interesting by placing valuable weapons and vehicles on the battlefield that either army can acquire. The player should see an asset and think, *I want my soldiers to fight with that.* Surviving assets can be recovered after victory and brought into subsequent battles.

**Gameplay loop:** Choose a mission using the existing interface → compete for assets → win the battle → recover surviving assets → deploy acquired equipment in subsequent missions.

Keep the mechanics intuitive and minimize micromanagement. Campaign selection, mission selection, mission descriptions and mission previews remain exactly as they are. Nonlinear mission selection already exists. Do not add asset previews, reward previews or new campaign progression mechanics. Any effect on mission choice is indirect.

## 2. Capturable battlefield assets

### 2.1 Initial asset types

| Asset | Category | Status |
|---|---|---|
| Sniper rifle | Weapon | Existing |
| Rocket launcher | Weapon | Existing |
| Tank | Vehicle | New |
| Helicopter | Vehicle | New |

Existing vehicles, including jeeps and walkers, must also be compatible with the capture, recovery and deployment systems. The system should accommodate additional weapons and vehicles in the future.

### 2.2 New vehicles

- **Tank:** five-person crew.
- **Helicopter:** two-person operating crew, with four additional passenger seats, for a maximum of six soldiers. Passengers can fire their currently equipped weapons out of the sides of the helicopter.
- Vehicle appearance, statistics and mounted weapons are not specified here.

### 2.3 Unclaimed assets and weapon racks

- Missions can contain empty operational vehicles that either army can enter and operate.
- Introduce weapon racks containing unequipped sniper rifles or rocket launchers. Soldiers from either army can acquire weapons from these racks.
- Implement the battlefield asset and weapon rack functionality before extending soldier AI to seek these assets.
- Weapons dropped by dead soldiers are separate loose battlefield pickups (see Section 4).

### 2.4 Competition for assets

Asset placement should create natural tactical opportunities without requiring scripted secondary objectives. For example, an enemy reaching a rocket launcher can use it against the player; an enemy reaching a tank can force the player to destroy a vehicle they otherwise could have recovered. The player can deploy soldiers near valuable empty vehicles to improve their chances of acquiring them first.

Do not introduce new vehicle crew elimination mechanics. Preserve existing occupant mechanics; an enemy-operated vehicle may be effectively lost to the player if defeating its occupants requires destroying it.

## 3. Soldier AI changes

### 3.1 Scope

Make modest extensions to the existing action-scoring system for both friendly and enemy soldiers. The goal is basic awareness of nearby available weapons and vehicles and a general tendency to pursue useful upgrades, not sophisticated asset-seeking strategy or a major AI overhaul.

### 3.2 Weapon acquisition

- When aware of an available weapon better than its current weapon, a soldier should consider moving to and acquiring it as an available action.
- Score that action alongside existing actions. Nearby useful weapons should be particularly attractive; distant weapons should generally be less attractive.
- Soldiers should be able to acquire weapons from racks and loose battlefield pickups.
- Do not make soldiers unconditionally abandon other priorities to pursue weapons.

### 3.3 Vehicle acquisition

- Soldiers should be aware of nearby empty vehicles and consider moving to and entering them through the existing action-scoring system.
- Distance and the usefulness of the vehicle should influence desirability. The initial focus is infantry acquiring available vehicles.
- Both armies should be able to operate the available vehicles autonomously. Do not require manual crew assignments.
- Do not add special logic for switching between vehicles in this implementation.

## 4. Weapon drops

- When a friendly or enemy soldier dies, their remaining nonstandard weapons drop onto the ground as unclaimed pickups.
- The standard infantry weapon (laser rifle) does not drop.
- Other soldiers from either army can acquire dropped weapons during battle.
- Rocket launchers are single-use items. Firing one consumes and destroys it. A soldier who has already used their rocket launcher does not drop that consumed launcher upon death.
- A surviving friendly soldier retains their remaining equipped weapons under the existing persistence rules.

## 5. Post-battle asset recovery

### 5.1 Victory

Keep the existing mission victory conditions unchanged. Capturing assets is not an additional victory requirement.

After a victorious battle, automatically recover all remaining recoverable weapons and surviving vehicles on the battlefield. Friendly soldiers do not need to physically visit or claim each asset before the mission ends.

For example, if six empty helicopters survive a victorious mission, the player acquires all six even if no friendly soldier entered them.

### 5.2 Recovery rules

| Asset condition | Outcome on victory |
|---|---|
| Unclaimed vehicle survives | Acquired |
| Friendly-operated vehicle survives | Acquired or retained if already owned |
| Vehicle destroyed | Lost |
| Unclaimed weapon remains in a rack or on the ground | Recovered |
| Weapon dropped by a dead friendly or enemy soldier remains on the ground | Recovered |
| Weapon carried by a surviving friendly soldier | Retained by that soldier |
| Consumed rocket launcher | Lost; cannot be recovered |

This means weapons dropped by fallen friendly soldiers can be recovered on victory if they remain available, rather than being automatically lost with their original owners.

On defeat, no new assets are recovered. Weapons dropped by fallen friendly soldiers are not recovered on a lost mission. Integrate these rules with existing campaign persistence and retry behavior; do not otherwise redesign defeat or retry handling.

Recovered assets persist for subsequent missions. Avoid duplicating existing player-owned vehicles or weapons when processing recovery.

### 5.3 Mission results

Extend the existing mission results screen with a simple summary of newly acquired assets. Show an icon for each acquired asset type and its quantity, e.g., a tank icon ×1 or a rocket launcher icon ×5. Reuse existing icons where available. No elaborate new results interface is required.

## 6. Hangar

### 6.1 Main Menu navigation and separate screens

- The current Main Menu workstation button labeled **Hangar** opens the existing Squad Management screen.
- Add a new Main Menu workstation-style button labeled **Squads**, matching the existing workstation visual style. It opens the existing Squad Management screen.
- Redirect the existing **Hangar** button to the new vehicle management screen.
- Keep Squad Management accessible and preserve its existing functionality. Squads and Hangar are separate screens; do not merge squad and vehicle management.
- Create the new **Hangar** screen by reusing the existing Squad Management 3D environment aboard the mothership.
- The Hangar displays all player-owned vehicles, whether purchased or recovered, including native and captured vehicles.
- The Hangar is a vehicle management screen, not a soldier or squad management screen.
- Do not add purchasing to the Hangar. Purchasing remains the responsibility of the Armory.
- There is no Hangar storage capacity limit.

### 6.2 Active and inactive groups

Display two groups of vehicles, organized by vehicle type:

- **Active:** vehicles automatically brought into subsequent battles.
- **Inactive:** vehicles that remain aboard the mothership.

Tapping an active vehicle moves it to the inactive group. Tapping an inactive vehicle moves it to the active group, subject to crew availability.

Vehicles are active by default, including newly acquired vehicles, subject to the same crew availability restriction. The player should be able to recover vehicles and continue to the next mission without visiting the Hangar.

### 6.3 Crew availability and active vehicle limits

- The Hangar should indicate whether the player's available soldier count is sufficient to operate the active vehicles and any vehicle the player is attempting to activate.
- The combined required operating crew of all active vehicles must not exceed the available soldier count.
- For a tank, count five required crew members. For a helicopter, count two required crew members; its four passenger seats are optional. Use the applicable crew requirements for existing vehicles.
- If activating another vehicle would exceed the available soldier count, prevent activation and provide feedback, such as “You don't have enough soldiers.”
- If the soldier count falls below the combined crew requirements of currently active vehicles, automatically move vehicles to the inactive group until the active group can be fielded again. Do not delete those vehicles from inventory.
- Apply the same constraint to default activation of newly acquired or purchased vehicles, so the player does not need to visit the Hangar to resolve an invalid active roster.
- No individual soldier-to-vehicle crew assignments are required in the Hangar.

The order in which vehicles are automatically deactivated has not been specified.

## 7. Friendly vehicle deployment

### 7.1 Automatic deployment

All active vehicles spawn empty on the friendly side of the battlefield at the start of a mission. Inactive vehicles do not spawn. Continue using the existing soldier deployment interface; players can deploy soldiers near vehicles they wish to prioritize, and soldiers autonomously enter vehicles through the expanded AI behavior.

### 7.2 Spawn points and placement

- Add an editable friendly vehicle spawn point/zone to mission definitions and the level editor.
- Place vehicles starting from the designated point and expand outward as more vehicles need to be placed.
- Space vehicles appropriately, use suitable terrain and keep them reachable by soldiers.
- Keep placement simple; do not create a separate vehicle deployment interface or an elaborate formation system.

### 7.3 Existing missions

Update existing missions with friendly vehicle spawn points. Initial placement can be automated by finding suitable locations far from enemy positions, accounting for navigable terrain and space for vehicles. Designers must be able to adjust these points afterward through the level editor.

## 8. Level editor

Extend the existing level editor to support:

- Placing empty operational vehicles independently of their crews, including tanks, helicopters and compatible existing vehicle types.
- Placing weapon racks with unequipped sniper rifles and rocket launchers independently of soldiers.
- Creating and editing friendly vehicle spawn points/zones.

Asset placement relative to enemy positions and friendly deployment areas is a tool for creating competition and tactical difficulty. No new mission types or mission-selection interfaces are required.

## 9. Remaining design decisions

The following details remain unspecified and should not be silently treated as finalized requirements:

- Tank and helicopter appearance, statistics and mounted weapons.
- How recovered unequipped weapons are stored and redistributed to soldiers.
- Which vehicles are automatically deactivated first when soldier numbers become insufficient.
- Whether and how vehicle damage persists between missions.

Inspect the existing systems first and raise consequential unresolved gameplay decisions with the designer as needed.

## 10. Instructions for the coding agent

This specification defines the gameplay requirements. Inspect the actual repository before choosing an implementation approach. In particular, examine soldier AI/action scoring, weapon ownership and consumption, vehicle registry and crew mechanics, battlefield entities, level editor and mission definitions, existing soldier deployment, mission results, Main Menu workstation navigation, Squad Management and its 3D environment, Armory, and campaign/profile persistence (including retries).

Reuse existing systems wherever appropriate. Establish the vehicle and weapon pickup functionality before extending AI behavior. Preserve campaign selection, mission selection and mission previews; keep the scope limited to strategic asset capture, recovery, inventory management and automatic vehicle deployment.

Do not expand the scope beyond this specification. Repository access was unavailable when this document was prepared, so verify descriptions of existing functionality against the code.
