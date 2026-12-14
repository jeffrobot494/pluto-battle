import { CONFIG, WEAPONS } from './config.ts';
import { TANK_ARMOR } from './damage-types.ts';
import { readSetting, writeSetting } from './settings-store.ts';

export const DEFAULT_TUNING = {
  count: CONFIG.defaultPerTeam as number, health: CONFIG.soldier.health as number,
  damage: WEAPONS[0].damage, range: WEAPONS[0].range, fireInterval: WEAPONS[0].interval,
  speed: CONFIG.soldier.speed as number, steepSpeed: 0.5, radius: CONFIG.soldier.radius as number,
  halfWidth: CONFIG.field.halfWidth as number, halfDepth: CONFIG.field.halfDepth as number,
  frontline: 10.4, columns: 10, columnSpacing: 1.04, rowSpacing: 0.88,
  jitterX: 0.04, jitterZ: 0.06, seed: CONFIG.seed as number, symmetricTerrain: 0, terrainRelief: 1.8,
  searchPadding: 5, searchInterval: 1, initialSearchDelay: 0.14, reactionDelay: 0.5,
  avoidanceDistance: 1.05, avoidanceStrength: 0.75, shallowAngle: 0.65, wideAngle: 1.2,
  moveRetryDelay: 0.2, flankStuckTime: 0.5, flankTimeout: 4, flankSpacing: 0.9, congestionCost: 5,
  flashDuration: CONFIG.hit.duration as number, flashIntensity: CONFIG.hit.intensity as number,
  gravity: CONFIG.physics.gravity as number, explosionRadius: CONFIG.explosion.radius as number,
  keepCorpses: 0,
  explosionDamage: CONFIG.explosion.damage as number, explosionImpulse: CONFIG.explosion.impulse as number,
  twistThreshold: 12, twistCoast: 0.4, zoneSpeed: 1,
  rocketRange: CONFIG.rocket.range as number, rocketSpeed: CONFIG.rocket.speed as number,
  rocketRadius: CONFIG.rocket.radius as number, rocketDamage: CONFIG.rocket.damage as number, rocketImpulse: CONFIG.rocket.impulse as number,
  rocketVehicleDamage: 150,
  truckPlacementDistance: 6, truckPlacementRetry: 14, truckRecruitRadius: 5, truckBoardingSpeed: 1.4, truckReservationTime: 3,
  walkerMinCrewRank: 1, walkerHealth: 600, walkerSpeed: 1.5, walkerTurnRate: 1.134,
  walkerTorsoArc: 1.745, walkerAimRate: 2.8, walkerCannonDamage: 50, walkerCannonRange: 25,
  walkerSplashRadius: 1.25, walkerSplashDamage: 15,
  walkerCannonInterval: 0.65, walkerCannonSpeed: 42, walkerSettledSpread: 2, walkerMovingSpread: 4,
  walkerBurstVolleys: 3, walkerBurstInterval: 0.12,
  walkerCoverHeight: 0.85, walkerTerrainStep: 0.85, walkerStride: 2.4, walkerStompDamage: 25, walkerFriendlyStomp: 1,
  truckHealth: 325, truckCrewArmor: 0.525, truckSpeed: 10.5, truckAcceleration: 8, truckBraking: 15,
  truckReverseSpeed: 3.8, truckTurnRate: 2.8, truckGrip: 9, truckSlope: 0.68, truckPathing: 1, truckRouteAlways: 1, truckRouteLookahead: 8,
  turretRange: 30, turretDamage: 24, turretInterval: 0.36,
  truckStandoff: 0.65, truckCrowdRisk: 1, truckFriendlyRisk: 3.5, truckRamAggression: 1.8,
  truckDecisionInterval: 1, truckCommitment: 0.8, truckDecisionsPerTick: 20,
  truckRamSpeed: 4.5, truckRamDamage: 19, truckRamImpulse: 2.2, truckImpactLoss: 0.18,
  truckBlastRadius: 3.4, truckBlastDamage: 64, truckBlastImpulse: 10,
  dozerHealth: 400, dozerSpeed: 4.5, dozerReverseSpeed: 2, dozerAcceleration: 3, dozerBraking: 9, dozerTurnRate: 1.3,
  dozerRamSpeed: 1, dozerRamDamage: 35, dozerRamImpulse: 3, dozerImpactLoss: 0.04,
  tankArmorLaser: TANK_ARMOR.laser, tankArmorBallistic: TANK_ARMOR.ballistic, tankArmorCannon: TANK_ARMOR.cannon,
  tankArmorExplosive: TANK_ARMOR.explosive, tankArmorImpact: TANK_ARMOR.impact,
  zenobianTankHealth: 900, zenobianTankSpeed: 6, zenobianTankReverseSpeed: 3, zenobianTankTurnRate: 1.1, zenobianTankRange: 26, zenobianTankDamage: 80, zenobianTankInterval: 1, zenobianTankSplashDamage: 12, zenobianTankSplashRadius: 1.2,
  sectoidTankHealth: 1000, sectoidTankSpeed: 4.5, sectoidTankReverseSpeed: 2, sectoidTankTurnRate: 0.85, sectoidTankRange: 28, sectoidTankDamage: 120, sectoidTankInterval: 1.4, sectoidTankSplashDamage: 18, sectoidTankSplashRadius: 1.6,
  terranTankHealth: 1500, terranTankSpeed: 3, terranTankReverseSpeed: 1.5, terranTankTurnRate: 0.6, terranTankRange: 32, terranTankDamage: 200, terranTankInterval: 2.2, terranTankSplashDamage: 25, terranTankSplashRadius: 2,
  plasmaCost: 2.4, plasmaCooldown: 25, plasmaDelay: 4, plasmaDuration: 1.2, plasmaDamage: 150, plasmaImpulse: 14,
  smokeCost: 0.2, smokeCooldown: 20, smokeDelay: 2, smokeDuration: 8,
  teleportCost: 0.3, teleportCooldown: 30, teleportDelay: 2, teleportDuration: 1,
  reinforceCost: 1.5, reinforceCooldown: 30, reinforceDelay: 2.5, reinforceDuration: 1.5, reinforceDensity: 0.1,
  podDamage: 40, podImpulse: 4,
};
export type TuningKey = keyof typeof DEFAULT_TUNING;
export type TuningValues = Record<TuningKey, number>;
export interface TuningDefinition {
  key: TuningKey; label: string; group: string; min: number; max: number; step: number;
  unit: string; restart: boolean; help: string; checkbox?: boolean;
}

function ability(key: TuningKey, label: string, min: number, max: number, step: number, unit: string, help: string): TuningDefinition {
  return { key, label, group: 'Abilities', min, max, step, unit, restart: false, help };
}
/** Cost, cooldown, delay and duration rows for one ability. */
function abilityTiming(id: string, name: string, effect: string): TuningDefinition[] {
  const key = (suffix: string) => `${id}${suffix}` as TuningKey;
  return [
    ability(key('Cost'), `${name} cost`, 0, 10, 0.05, 'cr/u²', `Credits per square unit of the held zone, rounded up. Missions charge it; the sandbox is free.`),
    ability(key('Cooldown'), `${name} cooldown`, 0, 180, 1, 's', 'Time after a cast before the same side can cast it again.'),
    ability(key('Delay'), `${name} delay`, 0, 10, 0.1, 's', 'Time between the cast and the moment it takes effect.'),
    ability(key('Duration'), `${name} duration`, 0.1, 30, 0.1, 's', effect),
  ];
}

function vehicle(key: TuningKey, label: string, min: number, max: number, step: number, unit: string, help: string): TuningDefinition {
  return { key, label, group: 'Vehicles', min, max, step, unit, restart: false, help };
}

export const TUNING: readonly TuningDefinition[] = [
  { key: 'gravity', label: 'Gravity strength', group: 'Physics & explosions', min: 0, max: 50, step: 0.1, unit: 'u/s²', restart: false, help: 'Downward acceleration. Applies immediately to airborne bodies; zero enables weightless testing.' },
  { key: 'keepCorpses', label: 'Keep settled corpses', group: 'Physics & explosions', min: 0, max: 1, step: 1, unit: '', restart: false, checkbox: true, help: 'Keep one in five fallen soldiers visible until the next battle. Toggle anytime to show or hide settled bodies.' },
  { key: 'explosionRadius', label: 'Explosion radius', group: 'Physics & explosions', min: 0.5, max: 20, step: 0.1, unit: 'u', restart: false, help: 'Radius of the next test explosion, measured in all three dimensions.' },
  { key: 'explosionDamage', label: 'Explosion damage', group: 'Physics & explosions', min: 0, max: 1000, step: 1, unit: 'HP', restart: false, help: 'Damage once to every living soldier inside the sphere, including allies. Zero tests motion only.' },
  { key: 'explosionImpulse', label: 'Explosion impulse', group: 'Physics & explosions', min: 0, max: 40, step: 0.1, unit: 'u/s', restart: false, help: 'Peak velocity change for unit-mass infantry. Falls linearly to zero at the sphere edge.' },
  { key: 'count', label: 'Soldiers per army', group: 'Deployment', min: 1, max: CONFIG.maxPerTeam, step: 1, unit: '', restart: true, help: 'Changes both armies, up to 5,000 each. Increasing the count automatically adds formation columns and expands the battlefield when needed. Start a new battle to deploy.' },
  { key: 'seed', label: 'Battle seed', group: 'Deployment', min: 0, max: 4294967295, step: 1, unit: '', restart: true, help: 'Controls deployment and combat randomness. New map rerolls this seed and terrain; Restart preserves both. Terrain seed appears in diagnostics.' },
  { key: 'symmetricTerrain', label: 'Symmetric terrain', group: 'Deployment', min: 0, max: 1, step: 1, unit: '', restart: true, checkbox: true, help: 'Mirror the battlefield so both armies face the same ground and cover. Off rolls each half independently for more natural maps. AI test scenarios turn it on for fairness. Applies to the next map.' },
  { key: 'terrainRelief', label: 'Terrain relief', group: 'Deployment', min: 0.25, max: 3, step: 0.05, unit: '×', restart: true, help: 'How tall generated terrain grows: cliffs, mesas, peaks and canyon walls. 1 is the original height; higher builds taller high ground with longer, winding ramps. Applies to the next map.' },
  { key: 'halfWidth', label: 'Battlefield half-width', group: 'Deployment', min: 6, max: 256, step: 0.5, unit: 'u', restart: true, help: 'Room on each side of the center line. Full width is twice this, up to 512 units.' },
  { key: 'halfDepth', label: 'Battlefield half-depth', group: 'Deployment', min: 8, max: 256, step: 0.5, unit: 'u', restart: true, help: 'Room in each direction of advance. Full depth is twice this, up to 512 units.' },
  { key: 'health', label: 'Soldier health', group: 'Soldiers & weapons', min: 10, max: 1000, step: 1, unit: 'HP', restart: false, help: 'Rescales surviving soldiers proportionally. Dead soldiers stay dead.' },
  { key: 'damage', label: 'Rifle damage', group: 'Soldiers & weapons', min: 1, max: 100, step: 1, unit: 'HP', restart: false, help: 'Damage per hit for both armies’ standard rifles.' },
  { key: 'range', label: 'Rifle range', group: 'Soldiers & weapons', min: 2, max: 30, step: 0.1, unit: 'u', restart: false, help: 'Longer range lets more ranks fire simultaneously.' },
  { key: 'fireInterval', label: 'Time between shots', group: 'Soldiers & weapons', min: 0.05, max: 3, step: 0.01, unit: 's', restart: false, help: 'Lower means faster fire. Preserves progress through the current cooldown.' },
  { key: 'speed', label: 'Movement speed', group: 'Soldiers & weapons', min: 0.2, max: 10, step: 0.1, unit: 'u/s', restart: false, help: 'Speed of advance and movement around neighbors.' },
  { key: 'steepSpeed', label: 'Steep terrain speed', group: 'Soldiers & weapons', min: 0.1, max: 1, step: 0.05, unit: '×', restart: false, help: 'Share of normal speed soldiers keep on steep terrain: slopes between about 48° and 60° (steeper is a wall).' },
  { key: 'radius', label: 'Collision radius', group: 'Soldiers & weapons', min: 0.1, max: 0.5, step: 0.01, unit: 'u', restart: true, help: 'Changes capsule size and solid footprint. Deployment spacing must accommodate it.' },
  { key: 'rocketRange', label: 'Rocket range', group: 'Rocket launcher', min: 2, max: 40, step: 0.1, unit: 'u', restart: false, help: 'Distance at which a soldier fires his single rocket. He uses it at the first chance, before any other gun.' },
  { key: 'rocketSpeed', label: 'Rocket speed', group: 'Rocket launcher', min: 2, max: 80, step: 0.5, unit: 'u/s', restart: false, help: 'Flight speed. Rockets fly straight at the lowest visible part of the target, so slow rockets land where he was standing.' },
  { key: 'rocketRadius', label: 'Rocket blast radius', group: 'Rocket launcher', min: 0.5, max: 20, step: 0.1, unit: 'u', restart: false, help: 'Explosion radius on impact, measured in all three dimensions. Hits friends, foes and the shooter.' },
  { key: 'rocketDamage', label: 'Rocket blast damage', group: 'Rocket launcher', min: 0, max: 1000, step: 1, unit: 'HP', restart: false, help: 'Damage once to every living soldier inside the blast, including allies.' },
  { key: 'rocketVehicleDamage', label: 'Rocket vehicle damage', group: 'Rocket launcher', min: 0, max: 1000, step: 1, unit: 'HP', restart: false, help: 'Separate explosive damage to each hull reached by a rocket blast. Infantry blast damage is unchanged.' },
  { key: 'rocketImpulse', label: 'Rocket blast impulse', group: 'Rocket launcher', min: 0, max: 40, step: 0.1, unit: 'u/s', restart: false, help: 'Peak velocity change at the blast center, falling linearly to zero at the edge.' },
  { key: 'frontline', label: 'Frontline distance', group: 'Formation', min: 0.6, max: 30, step: 0.1, unit: 'u', restart: true, help: 'Each army starts this far from center; the initial gap is twice this.' },
  { key: 'columns', label: 'Formation columns', group: 'Formation', min: 1, max: 128, step: 1, unit: '', restart: true, help: 'More columns give a wider, shallower formation.' },
  { key: 'columnSpacing', label: 'Column spacing', group: 'Formation', min: 0.25, max: 4, step: 0.01, unit: 'u', restart: true, help: 'Distance between adjacent columns.' },
  { key: 'rowSpacing', label: 'Row spacing', group: 'Formation', min: 0.25, max: 4, step: 0.01, unit: 'u', restart: true, help: 'Distance between ranks; affects congestion behind the frontline.' },
  { key: 'jitterX', label: 'Horizontal randomness', group: 'Formation', min: 0, max: 0.5, step: 0.01, unit: '±u', restart: true, help: 'Maximum random sideways offset from the deployment grid.' },
  { key: 'jitterZ', label: 'Forward randomness', group: 'Formation', min: 0, max: 0.5, step: 0.01, unit: 'u', restart: true, help: 'Random additional distance behind the starting frontline.' },
  { key: 'searchPadding', label: 'Search beyond range', group: 'Targeting', min: 0, max: 15, step: 0.1, unit: 'u', restart: false, help: 'Extra distance at which soldiers can pick an enemy to approach.' },
  { key: 'searchInterval', label: 'Target search interval', group: 'Targeting', min: 0.03, max: 3, step: 0.01, unit: 's', restart: false, help: 'Average time between looks around for a better or nearer enemy (each look varies ±25%). Longer is cheaper and less robotic; valid firing targets are retained.' },
  { key: 'initialSearchDelay', label: 'Initial search delay', group: 'Targeting', min: 0, max: 2, step: 0.01, unit: 's', restart: true, help: 'Maximum random delay before each newly deployed soldier’s first search.' },
  { key: 'reactionDelay', label: 'Reaction delay', group: 'Targeting', min: 0, max: 2, step: 0.01, unit: 's', restart: false, help: 'Average pause after a firing target dies before a soldier picks the next one (varies ±50%). Zero retargets on the next tick.' },
  { key: 'avoidanceDistance', label: 'Neighbor avoidance distance', group: 'Crowd steering', min: 0.3, max: 3, step: 0.05, unit: 'u', restart: false, help: 'Distance at which neighbors influence steering. Solid collision always remains active.' },
  { key: 'avoidanceStrength', label: 'Neighbor avoidance strength', group: 'Crowd steering', min: 0, max: 3, step: 0.05, unit: '', restart: false, help: 'Higher values encourage spreading; lower values allow tighter crowds.' },
  { key: 'shallowAngle', label: 'Shallow detour angle', group: 'Crowd steering', min: 0.1, max: 1.5, step: 0.05, unit: 'rad', restart: false, help: 'First pair of left/right alternatives when forward motion is blocked.' },
  { key: 'wideAngle', label: 'Wide detour angle', group: 'Crowd steering', min: 0.2, max: 1.57, step: 0.05, unit: 'rad', restart: false, help: 'Wider left/right alternatives, followed by a sideways attempt in both directions.' },
  { key: 'moveRetryDelay', label: 'Blocked-move wait', group: 'Crowd steering', min: 0, max: 2, step: 0.01, unit: 's', restart: false, help: 'Average wait before trying to move again after every way forward was blocked (varies ±50%). Zero retries every tick.' },
  { key: 'flankStuckTime', label: 'Flank stuck time', group: 'Crowd steering', min: 0.1, max: 3, step: 0.05, unit: 's', restart: false, help: 'How long a soldier must make almost no progress before it heads around the edge of its own firing line.' },
  { key: 'flankTimeout', label: 'Flank commitment', group: 'Crowd steering', min: 0.5, max: 12, step: 0.1, unit: 's', restart: false, help: 'Maximum time spent pursuing one flank position before choosing again.' },
  { key: 'flankSpacing', label: 'Flank spacing', group: 'Crowd steering', min: 0.4, max: 4, step: 0.05, unit: 'u', restart: false, help: 'Distance beyond the firing line edge where blocked soldiers aim; each repeated block adds more.' },
  { key: 'congestionCost', label: 'Congestion avoidance', group: 'Crowd steering', min: 0, max: 10, step: 0.1, unit: '', restart: false, help: 'Extra path cost through densely packed friendly cells, so soldiers spread onto alternate routes. Zero routes everyone down the single shortest path.' },
  { key: 'flashDuration', label: 'Damage-flash duration', group: 'Hit feedback', min: 0.02, max: 0.5, step: 0.01, unit: 's', restart: false, help: 'Duration of Pluto’s white hit flash.' },
  { key: 'flashIntensity', label: 'Damage-flash intensity', group: 'Hit feedback', min: 0.1, max: 3, step: 0.1, unit: '', restart: false, help: 'Brightness of the emissive hit flash.' },
  { key: 'twistThreshold', label: 'Twist start angle', group: 'Camera', min: 0, max: 45, step: 1, unit: '°', restart: false, help: 'How far two fingers must twist before the camera starts turning. Higher keeps pinch-to-zoom from rotating the view by accident.' },
  { key: 'twistCoast', label: 'Twist coasting', group: 'Camera', min: 0, max: 2, step: 0.05, unit: 's', restart: false, help: 'How long the camera keeps spinning after a twist is released mid-motion. Zero stops the moment fingers lift; touching the screen always stops it.' },
  { key: 'zoneSpeed', label: 'Zone growth speed', group: 'Controls', min: 0.1, max: 5, step: 0.05, unit: '×', restart: false, help: 'How fast the zone circle grows while you tap and hold the ground. Higher reaches a big zone sooner; lower makes small zones easier to aim.' },
  vehicle('truckPlacementDistance', 'Placement distance', 0.5, 15, 0.1, 'u', 'How far from a crew the game searches for open ground and a clear exit.'),
  vehicle('truckPlacementRetry', 'Placement retry window', 0.5, 60, 0.1, 's', 'How long a painted crew waits for a spot. Waiting soldiers keep fighting.'),
  vehicle('truckRecruitRadius', 'Recruitment radius', 0.5, 12, 0.1, 'u', 'How far a truck looks for soldiers to fill empty seats.'),
  vehicle('truckBoardingSpeed', 'Boarding speed limit', 0.1, 5, 0.1, 'u/s', 'Maximum chassis speed at which a recruit can board.'),
  vehicle('truckReservationTime', 'Seat reservation timeout', 0.5, 12, 0.1, 's', 'How long a truck waits for a recruit to reach a reserved seat.'),
  { ...vehicle('walkerMinCrewRank', 'Minimum walker crew rank', 1, 10, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerHealth', 'Walker hull health', 25, 3000, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerSpeed', 'Walker speed', 0.1, 5, 0.1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerTurnRate', 'Walker turn rate', 0.1, 3, 0.01, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerTorsoArc', 'Walker torso arc', 0.2, 3.14, 0.01, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerAimRate', 'Walker aim speed', 0.1, 8, 0.1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerCannonDamage', 'Cannon damage', 1, 200, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerCannonRange', 'Cannon range', 3, 40, 0.5, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerSplashRadius', 'Cannon splash radius', 0, 4, 0.05, 'u', 'Small impact blast; zero disables splash. Applies next battle.'), restart: true },
  { ...vehicle('walkerSplashDamage', 'Cannon splash damage', 0, 100, 1, 'HP', 'Maximum secondary damage, falling to zero at the edge. Excludes allies and the direct-hit target. Applies next battle.'), restart: true },
  { ...vehicle('walkerCannonInterval', 'Cannon burst cooldown', 0.1, 5, 0.05, 's', 'Pause after the last paired volley of a burst. Applies next battle.'), restart: true },
  { ...vehicle('walkerBurstVolleys', 'Cannon volleys per burst', 1, 8, 1, '', 'Both cannons fire together on every volley. Applies next battle.'), restart: true },
  { ...vehicle('walkerBurstInterval', 'Cannon burst volley interval', 0.05, 1, 0.01, 's', 'Time between paired volleys within a burst. Applies next battle.'), restart: true },
  { ...vehicle('walkerCannonSpeed', 'Cannon bolt speed', 5, 100, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerSettledSpread', 'Cannon settled spread', 0, 15, 0.1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerMovingSpread', 'Cannon walking spread', 0, 20, 0.1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerCoverHeight', 'Walker cover height', 0.1, 1.2, 0.05, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerTerrainStep', 'Walker terrain step', 0.05, 1.2, 0.05, 'u', 'Maximum ground height difference beneath the body and each foot. Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerStride', 'Walker stride', 0.8, 2.4, 0.1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerStompDamage', 'Foot strike damage', 0, 200, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  { ...vehicle('walkerFriendlyStomp', 'Foot strikes hurt allies', 0, 1, 1, '', 'Shared by both armies; applies next battle.'), restart: true },
  vehicle('truckHealth', 'Hull health', 25, 1500, 1, 'HP', 'Rescales surviving hulls proportionally.'),
  vehicle('truckCrewArmor', 'Crew armor', 0, 0.95, 0.01, '', 'Fraction of incoming damage absorbed while seated. Does not protect against the truck’s own destruction.'),
  vehicle('truckSpeed', 'Top speed', 2, 24, 0.1, 'u/s', 'Maximum forward speed on open ground.'),
  vehicle('truckAcceleration', 'Acceleration', 1, 24, 0.1, 'u/s²', 'How quickly a driver can build forward or reverse speed.'),
  vehicle('truckBraking', 'Braking', 1, 32, 0.1, 'u/s²', 'How quickly the truck slows when a driver brakes or the driver’s seat is empty.'),
  vehicle('truckReverseSpeed', 'Reverse speed', 0.5, 10, 0.1, 'u/s', 'Maximum speed while backing out.'),
  vehicle('truckTurnRate', 'Turn rate', 0.5, 5, 0.05, 'rad/s', 'Maximum steering rate. Faster travel makes turns wider.'),
  vehicle('truckGrip', 'Lateral grip', 1, 24, 0.1, '/s', 'How quickly the tires pull a slide back in line with the chassis.'),
  vehicle('truckSlope', 'Slope limit', 0.1, 1.2, 0.01, '', 'Steepest grade the chassis can cross, in rise per unit of run.'),
  { ...vehicle('truckPathing', 'Truck pathfinding', 0, 1, 1, '', 'Drivers follow a driving-distance map around walls, cliffs and canyons. Off aims straight at the enemy, as before, for A/B checks.'), checkbox: true },
  { ...vehicle('truckRouteAlways', 'Always follow route', 0, 1, 1, '', 'Drivers follow the truck route even when the straight line looks clear and in close fights. Off drives straight whenever the next stretch is clear.'), checkbox: true },
  vehicle('truckRouteLookahead', 'Route lookahead', 3, 20, 0.5, 'u', 'How far along the truck route a driver aims, in driving distance. Longer cuts corners harder but checks more ground.'),
  vehicle('turretRange', 'Turret range', 1, 80, 0.1, 'u', 'Reach of the mounted laser, in world units.'),
  vehicle('turretDamage', 'Turret damage', 1, 150, 1, 'HP', 'Damage per mounted laser hit, before crew armor.'),
  vehicle('turretInterval', 'Turret shot interval', 0.05, 3, 0.01, 's', 'Cooldown of the mounted laser, separate from the crew’s weapons.'),
  vehicle('truckStandoff', 'Turret standoff', 0.1, 0.99, 0.01, '', 'Desired firing distance within the gap between rifle and turret range. Higher values keep more distance.'),
  vehicle('truckCrowdRisk', 'Crowd risk', 0, 5, 0.05, '', 'How strongly drivers avoid return fire and dense groups along a route.'),
  vehicle('truckFriendlyRisk', 'Friendly risk', 0, 15, 0.1, '', 'How strongly drivers avoid driving through allied soldiers.'),
  vehicle('truckRamAggression', 'Ram aggression', 0, 4, 0.05, '', 'How much drivers favor a charge when they have a run-up. Zero disables deliberate charges.'),
  vehicle('truckDecisionInterval', 'Decision interval', 0.2, 4, 0.05, 's', 'Time between routine driving decisions, staggered across trucks.'),
  vehicle('truckCommitment', 'Route commitment', 0.2, 4, 0.05, 's', 'How long drivers stick to a clear route before considering a change.'),
  vehicle('truckDecisionsPerTick', 'Decisions per tick', 1, 32, 1, '', 'Shared limit on detailed driving decisions in one simulation tick.'),
  vehicle('truckRamSpeed', 'Ram threshold', 1, 15, 0.1, 'u/s', 'Closing speed in the contact direction needed to deal ram damage.'),
  vehicle('truckRamDamage', 'Ram damage scaling', 0, 80, 0.1, 'HP/(u/s)', 'Damage per unit of closing speed above the threshold.'),
  vehicle('truckRamImpulse', 'Ram impulse scaling', 0, 8, 0.1, '', 'Knockback per unit of closing speed above the threshold.'),
  vehicle('truckImpactLoss', 'Impact speed loss', 0, 0.9, 0.01, '', 'Fraction of chassis speed lost with each ram.'),
  vehicle('truckBlastRadius', 'Destruction blast radius', 0.5, CONFIG.explosion.maxRadius, 0.1, 'u', 'Radius of the blast when the hull is destroyed.'),
  vehicle('truckBlastDamage', 'Destruction blast damage', 0, 1000, 1, 'HP', 'Damage to each former rider and to nearby soldiers and hulls.'),
  vehicle('truckBlastImpulse', 'Destruction blast impulse', 0, 40, 0.1, 'u/s', 'Peak blast velocity change. Former riders are thrown from their seats.'),
  vehicle('dozerHealth', 'Dozer hull health', 25, 4000, 1, 'HP', 'Before armor, which turns away most laser and bullet damage. Rescales surviving dozers proportionally.'),
  vehicle('tankArmorLaser', 'Tank laser damage multiplier', 0, 2, .01, '×', 'Fraction of laser damage applied to all tank hulls.'),
  vehicle('tankArmorBallistic', 'Tank ballistic damage multiplier', 0, 2, .01, '×', 'Fraction of ballistic damage applied to all tank hulls.'),
  vehicle('tankArmorCannon', 'Tank cannon damage multiplier', 0, 2, .01, '×', 'Fraction of cannon damage applied to all tank hulls.'),
  vehicle('tankArmorExplosive', 'Tank explosive damage multiplier', 0, 2, .01, '×', 'Fraction of explosive damage applied to all tank hulls.'),
  vehicle('tankArmorImpact', 'Tank impact damage multiplier', 0, 2, .01, '×', 'Fraction of impact damage applied to all tank hulls.'),
  vehicle('zenobianTankHealth', 'Zenobian light tank hull health', 25, 4000, 1, 'HP', 'Applies to both armies.'),
  vehicle('zenobianTankSpeed', 'Zenobian light tank forward speed', 0.5, 12, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('zenobianTankReverseSpeed', 'Zenobian light tank reverse speed', 0.2, 6, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('zenobianTankTurnRate', 'Zenobian light tank turn speed', 0.2, 4, 0.05, 'rad/s', 'Applies to both armies.'),
  vehicle('zenobianTankRange', 'Zenobian light tank cannon range', 3, 48, 0.5, 'u', 'Applies to both armies.'),
  vehicle('zenobianTankDamage', 'Zenobian light tank cannon damage', 1, 1000, 1, 'HP', 'Applies to both armies.'),
  vehicle('zenobianTankInterval', 'Zenobian light tank firing cycle', 0.1, 8, 0.05, 's', 'Applies to both armies.'),
  vehicle('zenobianTankSplashDamage', 'Zenobian light tank splash damage', 0, 200, 1, 'HP', 'Applies to both armies.'),
  vehicle('zenobianTankSplashRadius', 'Zenobian light tank splash radius', 0, 6, 0.05, 'u', 'Applies to both armies.'),
  vehicle('sectoidTankHealth', 'Sectoid assault tank hull health', 25, 4000, 1, 'HP', 'Applies to both armies.'),
  vehicle('sectoidTankSpeed', 'Sectoid assault tank forward speed', 0.5, 12, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('sectoidTankReverseSpeed', 'Sectoid assault tank reverse speed', 0.2, 6, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('sectoidTankTurnRate', 'Sectoid assault tank turn speed', 0.2, 4, 0.05, 'rad/s', 'Applies to both armies.'),
  vehicle('sectoidTankRange', 'Sectoid assault tank cannon range', 3, 48, 0.5, 'u', 'Applies to both armies.'),
  vehicle('sectoidTankDamage', 'Sectoid assault tank cannon damage', 1, 1000, 1, 'HP', 'Applies to both armies.'),
  vehicle('sectoidTankInterval', 'Sectoid assault tank firing cycle', 0.1, 8, 0.05, 's', 'Applies to both armies.'),
  vehicle('sectoidTankSplashDamage', 'Sectoid assault tank splash damage', 0, 200, 1, 'HP', 'Applies to both armies.'),
  vehicle('sectoidTankSplashRadius', 'Sectoid assault tank splash radius', 0, 6, 0.05, 'u', 'Applies to both armies.'),
  vehicle('terranTankHealth', 'Ancient Terran siege tank hull health', 25, 4000, 1, 'HP', 'Applies to both armies.'),
  vehicle('terranTankSpeed', 'Ancient Terran siege tank forward speed', 0.5, 12, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('terranTankReverseSpeed', 'Ancient Terran siege tank reverse speed', 0.2, 6, 0.1, 'u/s', 'Applies to both armies.'),
  vehicle('terranTankTurnRate', 'Ancient Terran siege tank turn speed', 0.2, 4, 0.05, 'rad/s', 'Applies to both armies.'),
  vehicle('terranTankRange', 'Ancient Terran siege tank cannon range', 3, 48, 0.5, 'u', 'Applies to both armies.'),
  vehicle('terranTankDamage', 'Ancient Terran siege tank cannon damage', 1, 1000, 1, 'HP', 'Applies to both armies.'),
  vehicle('terranTankInterval', 'Ancient Terran siege tank firing cycle', 0.1, 8, 0.05, 's', 'Applies to both armies.'),
  vehicle('terranTankSplashDamage', 'Ancient Terran siege tank splash damage', 0, 200, 1, 'HP', 'Applies to both armies.'),
  vehicle('terranTankSplashRadius', 'Ancient Terran siege tank splash radius', 0, 6, 0.05, 'u', 'Applies to both armies.'),
  vehicle('dozerSpeed', 'Dozer top speed', 0.5, 12, 0.1, 'u/s', 'Maximum forward speed on open ground.'),
  vehicle('dozerReverseSpeed', 'Dozer reverse speed', 0.2, 6, 0.1, 'u/s', 'Maximum speed while backing out.'),
  vehicle('dozerAcceleration', 'Dozer acceleration', 0.5, 16, 0.1, 'u/s²', 'How quickly the driver builds forward or reverse speed.'),
  vehicle('dozerBraking', 'Dozer braking', 0.5, 32, 0.1, 'u/s²', 'How quickly the dozer slows when braking or driverless.'),
  vehicle('dozerTurnRate', 'Dozer turn rate', 0.2, 4, 0.05, 'rad/s', 'Maximum steering rate. Faster travel makes turns wider.'),
  vehicle('dozerRamSpeed', 'Dozer crush threshold', 0, 10, 0.1, 'u/s', 'Closing speed in the contact direction needed to run a soldier over.'),
  vehicle('dozerRamDamage', 'Dozer crush damage scaling', 0, 120, 0.5, 'HP/(u/s)', 'Damage per unit of closing speed above the threshold.'),
  vehicle('dozerRamImpulse', 'Dozer crush impulse scaling', 0, 8, 0.1, '', 'Knockback per unit of closing speed above the threshold.'),
  vehicle('dozerImpactLoss', 'Dozer impact speed loss', 0, 0.9, 0.01, '', 'Fraction of chassis speed lost with each soldier run over.'),
  ...abilityTiming('plasma', 'Plasma', 'How long the blast glows after the bolt lands (visual only).'),
  ability('plasmaDamage', 'Plasma damage', 0, 500, 1, 'HP', 'Damage once to every soldier (and hull) in the bolt’s 1.5 u blast, friend or foe. The bolt lands up to 1.5 u from the aim point.'),
  ability('plasmaImpulse', 'Plasma impulse', 0, 40, 0.1, 'u/s', 'Peak velocity change from the bolt’s blast.'),
  ...abilityTiming('smoke', 'Smoke', 'How long the smoke hangs. Blocks shots into, out of, and through the area; blasts still hit soldiers inside.'),
  ...abilityTiming('teleport', 'Teleport', 'How long the beam lingers after it fires (visual only).'),
  ...abilityTiming('reinforce', 'Reinforcement', 'How long the pod smoke lingers after landing (visual only).'),
  ability('reinforceDensity', 'Reinforcements per area', 0.01, 1, 0.01, '/u²', 'Soldiers a drop pod carries per square unit of zone, at least one. Missions take them from the reserve in order.'),
  ability('podDamage', 'Pod blast damage', 0, 500, 1, 'HP', `Damage from the landing blast (radius ${CONFIG.podBlastRadius}) to everyone nearby, friend or foe.`),
  ability('podImpulse', 'Pod blast impulse', 0, 40, 0.1, 'u/s', 'Peak velocity change from the landing blast.'),
];

export function validValue(key: TuningKey, value: number) {
  const def = TUNING.find(d => d.key === key)!;
  return Number.isFinite(value) && value >= def.min && value <= def.max && (def.step !== 1 || Number.isInteger(value));
}
export function deploymentError(v: TuningValues): string | null {
  for (const def of TUNING) if (!validValue(def.key, v[def.key])) return `${def.label} must be between ${def.min} and ${def.max}.`;
  const diameter = v.radius * 2 + 0.002;
  const columns = Math.min(v.columns, v.count), rows = Math.ceil(v.count / v.columns);
  if (columns > 1 && v.columnSpacing - v.jitterX * 2 < diameter) return 'Increase column spacing or reduce radius / horizontal randomness to avoid overlapping spawns.';
  if (rows > 1 && v.rowSpacing - v.jitterZ < diameter) return 'Increase row spacing or reduce radius / forward randomness to avoid overlapping spawns.';
  // Conservative envelope includes every possible seeded offset, not only one lucky seed.
  const halfFormation = (columns - 1) / 2 * v.columnSpacing;
  if (halfFormation + v.jitterX + v.radius > v.halfWidth) return 'The formation is wider than the battlefield. Increase half-width or reduce columns / column spacing.';
  if (v.frontline + (rows - 1) * v.rowSpacing + v.jitterZ + v.radius > v.halfDepth) return 'The formation is deeper than the battlefield. Increase half-depth / columns, or reduce frontline distance / row spacing.';
  if (v.frontline * 2 < diameter) return 'Increase frontline distance so the opposing armies do not overlap.';
  return null;
}
/** Count edits grow the level and rebalance ranks when necessary; already-fitting custom formations stay intact. */
export function expandDeployment(values: TuningValues): TuningValues {
  const v = { ...values };
  if (!validValue('count', v.count)) return v;
  const envelope = () => ({
    width: (Math.min(v.columns, v.count) - 1) * v.columnSpacing / 2 + v.jitterX + v.radius,
    depth: v.frontline + (Math.ceil(v.count / v.columns) - 1) * v.rowSpacing + v.jitterZ + v.radius,
  });
  let size = envelope();
  if (size.width <= v.halfWidth && size.depth <= v.halfDepth) return v;
  // Balance the whole battlefield (two armies) rather than one long, narrow army.
  v.columns = Math.min(TUNING.find(d => d.key === 'columns')!.max,
    Math.max(v.columns, Math.ceil(Math.sqrt(2 * v.count * v.rowSpacing / v.columnSpacing))));
  size = envelope();
  for (const [key, required] of [['halfWidth', size.width], ['halfDepth', size.depth]] as const) {
    const limit = TUNING.find(d => d.key === key)!.max;
    v[key] = Math.min(limit, Math.max(v[key], Math.ceil((required + 4) * 2) / 2));
  }
  return v;
}
/**
 * Tuning values saved from the sandbox's "Save to defaults" button (content/tuning-defaults.json). Missions start from
 * DEFAULT_TUNING with these on top; the sandbox, tests and AI harness keep the factory DEFAULT_TUNING.
 */
export type TuningDefaults = Partial<TuningValues>;
export interface TuningDefaultsFile { version: 1; values: TuningDefaults }
/** Keeps only known keys with in-range values, so a bad or outdated entry falls back to the factory default. */
export function parseTuningDefaults(text: string): TuningDefaults {
  const values: TuningDefaults = {}, saved = (JSON.parse(text) as Partial<TuningDefaultsFile>).values ?? {};
  for (const { key } of TUNING) if (validValue(key, (saved as Record<string, number>)[key])) values[key] = saved[key];
  return values;
}
/** The keys of one tuning panel tab. */
export function tuningGroupKeys(group: string): TuningKey[] { return TUNING.filter(def => def.group === group).map(def => def.key); }

const storageKey = 'pluto-battle-tuning-v1';
export function loadTuning(): TuningValues {
  try {
    const saved = JSON.parse(readSetting(storageKey) ?? '{}'), values = { ...DEFAULT_TUNING };
    for (const { key } of TUNING) if (validValue(key, saved[key])) values[key] = saved[key];
    // Apply the requested rank-1 default to browsers that saved the original rank-2 default.
    // Do this once, so later deliberate tuning changes remain intact.
    const walkerRankMigration = 'pluto-battle-walker-rank-1-default';
    if (!readSetting(walkerRankMigration)) {
      if (saved.walkerMinCrewRank === 2) values.walkerMinCrewRank = 1;
      try {
        if (saved.walkerMinCrewRank === 2) writeSetting(storageKey, JSON.stringify({ ...saved, walkerMinCrewRank: 1 }));
        writeSetting(walkerRankMigration, '1');
      } catch { /* The current session still uses rank 1 when preferences cannot be written. */ }
    }
    // Upgrade stored factory cannon stats once, while preserving custom tuning.
    const cannonMigration = 'pluto-battle-walker-cannon-25-50-splash';
    if (!readSetting(cannonMigration)) {
      if (saved.walkerCannonRange === 13) values.walkerCannonRange = 25;
      if (saved.walkerCannonDamage === 24) values.walkerCannonDamage = 50;
      try {
        const migrated = { ...saved, walkerMinCrewRank: values.walkerMinCrewRank };
        if (saved.walkerCannonRange === 13) migrated.walkerCannonRange = 25;
        if (saved.walkerCannonDamage === 24) migrated.walkerCannonDamage = 50;
        writeSetting(storageKey, JSON.stringify(migrated));
        writeSetting(cannonMigration, '1');
      } catch { /* Current session still uses the upgraded defaults. */ }
    }
    const terrainStepMigration = 'pluto-battle-walker-terrain-step-085';
    if (!readSetting(terrainStepMigration)) {
      if (saved.walkerTerrainStep === .45) values.walkerTerrainStep = .85;
      try {
        if (saved.walkerTerrainStep === .45) {
          const migrated = JSON.parse(readSetting(storageKey) ?? '{}');
          writeSetting(storageKey, JSON.stringify({ ...migrated, walkerTerrainStep: .85 }));
        }
        writeSetting(terrainStepMigration, '1');
      } catch { /* Current session still uses the higher terrain allowance. */ }
    }
    // Plasma became one bolt (blast damage, not damage over time) and both abilities got new delays: replace stored
    // values that match an old factory setting (or the old three-second delay) and keep other custom ones.
    const plasmaBoltMigration = 'pluto-battle-plasma-bolt';
    if (!readSetting(plasmaBoltMigration)) {
      const old: [TuningKey, number[]][] = [['plasmaDelay', [1.5, 3]], ['smokeDelay', [0.6, 3]], ['plasmaDuration', [4]], ['plasmaDamage', [60]], ['plasmaCost', [0.6]]];
      const changed: Partial<TuningValues> = {};
      for (const [key, factory] of old) if (factory.includes(saved[key])) changed[key] = DEFAULT_TUNING[key];
      Object.assign(values, changed);
      try {
        if (Object.keys(changed).length) writeSetting(storageKey, JSON.stringify({ ...JSON.parse(readSetting(storageKey) ?? '{}'), ...changed }));
        writeSetting(plasmaBoltMigration, '1');
      } catch { /* Current session still uses the new plasma and smoke values. */ }
    }
    // The factory rocket blast radius fell from 4 to 2.8: replace a stored old factory value, keep custom ones.
    const rocketRadiusMigration = 'pluto-battle-rocket-radius-2-8';
    if (!readSetting(rocketRadiusMigration)) {
      if (saved.rocketRadius === 4) values.rocketRadius = DEFAULT_TUNING.rocketRadius;
      try {
        if (saved.rocketRadius === 4) writeSetting(storageKey, JSON.stringify({ ...JSON.parse(readSetting(storageKey) ?? '{}'), rocketRadius: DEFAULT_TUNING.rocketRadius }));
        writeSetting(rocketRadiusMigration, '1');
      } catch { /* Current session still uses the smaller blast. */ }
    }
    // The factory turret damage rose from 20 to 24: replace a stored old factory value, keep custom ones.
    const turretDamageMigration = 'pluto-battle-turret-damage-24';
    if (!readSetting(turretDamageMigration)) {
      if (saved.turretDamage === 20) values.turretDamage = DEFAULT_TUNING.turretDamage;
      try {
        if (saved.turretDamage === 20) writeSetting(storageKey, JSON.stringify({ ...JSON.parse(readSetting(storageKey) ?? '{}'), turretDamage: DEFAULT_TUNING.turretDamage }));
        writeSetting(turretDamageMigration, '1');
      } catch { /* Current session still uses the higher damage. */ }
    }
    // The factory truck ram aggression rose from 1.1 to 1.8: replace a stored old factory value, keep custom ones.
    const ramAggressionMigration = 'pluto-battle-truck-ram-aggression-1-8';
    if (!readSetting(ramAggressionMigration)) {
      if (saved.truckRamAggression === 1.1) values.truckRamAggression = DEFAULT_TUNING.truckRamAggression;
      try {
        if (saved.truckRamAggression === 1.1) writeSetting(storageKey, JSON.stringify({ ...JSON.parse(readSetting(storageKey) ?? '{}'), truckRamAggression: DEFAULT_TUNING.truckRamAggression }));
        writeSetting(ramAggressionMigration, '1');
      } catch { /* Current session still uses the more aggressive charges. */ }
    }
    // The factory turret range rose from 17.7 to 22, then to 30: replace a stored old factory value, keep custom ones.
    const turretRangeMigration = 'pluto-battle-turret-range-30';
    const oldFactoryRange = saved.turretRange === 17.7 || saved.turretRange === 22 || saved.turretRange === 50;
    if (!readSetting(turretRangeMigration)) {
      if (oldFactoryRange) values.turretRange = DEFAULT_TUNING.turretRange;
      try {
        if (oldFactoryRange) writeSetting(storageKey, JSON.stringify({ ...JSON.parse(readSetting(storageKey) ?? '{}'), turretRange: DEFAULT_TUNING.turretRange }));
        writeSetting(turretRangeMigration, '1');
      } catch { /* Current session still uses the longer range. */ }
    }
    return deploymentError(values) ? { ...DEFAULT_TUNING } : values;
  } catch { return { ...DEFAULT_TUNING }; }
}
export function saveTuning(values: TuningValues) {
  if (deploymentError(values)) return;
  try { writeSetting(storageKey, JSON.stringify(values)); } catch { /* In-memory tuning still works when browser storage is unavailable. */ }
}
