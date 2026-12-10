/**
 * Named model inputs. The observation measures each feature in its own unit; the weight file stores the order,
 * scale and clamp, so a scaled input is clamp(raw / scale, min, max). ai/README.md documents these for Astra.
 * Changing a feature's meaning invalidates every weight file that names it: add a new name instead.
 */

export const CANDIDATE_KINDS = ['holdIdle', 'holdShoot', 'cover', 'backAway', 'reposition', 'advance', 'fallBack', 'toLine', 'coverSlot', 'jump'] as const;
export type CandidateKind = typeof CANDIDATE_KINDS[number];

export interface FeatureDef { name: string; unit: string; scale: number; clamp: [number, number]; about: string }

/** Prediction horizon for exposure and damage features, in seconds. */
export const HORIZON = 2;

export const FEATURES: readonly FeatureDef[] = [
  { name: 'expectedHit', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Estimated projectile hit fraction for this firing option, from spread, range and motion; not an impact roll.' },
  { name: 'expectedDamageShare', unit: 'hp fraction', scale: 1, clamp: [0, 1], about: 'Expected damage in the horizon after projectile travel and aim error / target health.' },
  { name: 'projectileTravel', unit: 's', scale: 1, clamp: [0, 2], about: 'Flight time from the proposed firing position to the target.' },
  { name: 'aimSettled', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Progress from moving to settled weapon accuracy at the current position.' },
  { name: 'kindJump', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Spend Jumpjets to reach this landing point; offered only to trained carriers with the skill attached.' },
  { name: 'trainedJumpjets', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Carries Jumpjets, is trained, and the model has the Jumpjets skill.' },
  { name: 'jumpEscapeGain', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Jump only: current exposure minus landing exposure and sampled flight damage; positive means safer.' },
  { name: 'jumpShotGain', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Jump only: gains a clear firing lane to a target already in weapon range at the starting point.' },
  { name: 'jumpRouteSaved', unit: 's', scale: 4, clamp: [0, 1], about: 'Jump only: walking time to make the same route progress minus flight time. Zero with an existing clear shot or an unknown route.' },

  // The soldier
  { name: 'hp', unit: 'hp', scale: 100, clamp: [0, 1], about: 'Own health.' },
  { name: 'recentDamage', unit: 'hp', scale: 100, clamp: [0, 1], about: 'Damage taken recently (decays by 10% per decision, about 2 s memory).' },
  { name: 'cooldown', unit: 's', scale: 1, clamp: [0, 1], about: 'Time until the soldier can fire again.' },
  { name: 'outranged', unit: 'flag', scale: 1, clamp: [0, 1], about: '1 if the target out-reaches every weapon the soldier carries.' },
  // Allies and enemies
  { name: 'enemyShare', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Enemies alive / all soldiers alive, map-wide.' },
  { name: 'alliesNear', unit: 'soldiers', scale: 4, clamp: [0, 1], about: 'Living allies within 4 u of the destination.' },
  // Candidate kind (one-hot)
  { name: 'kindHoldIdle', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Hold position, trigger released.' },
  { name: 'kindHoldShoot', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Hold position and shoot the target.' },
  { name: 'kindCover', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Move to a nearby point hidden from the main threats.' },
  { name: 'kindBackAway', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Step directly away from the main threat.' },
  { name: 'kindReposition', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Move to the nearest nearby point with a clear shot at the target.' },
  { name: 'kindAdvance', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Step along the navigation field (toward the enemy).' },
  // The proposed action
  { name: 'travelTime', unit: 's', scale: 2, clamp: [0, 1], about: 'Walking time to the waypoint (0 for holds).' },
  { name: 'fires', unit: 'flag', scale: 1, clamp: [0, 1], about: 'The action pulls the trigger when the game allows. With long shots (v7), a shot is graded like shotFromDest.' },
  { name: 'shotNow', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Target in range with a clear lane (terrain and allies) from the current position. With long shots (v7): its hit chance against one at effective range, (range / d)^2 beyond it.' },
  { name: 'shotFromDest', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Target in range with a clear lane from the waypoint. With long shots (v7): graded like shotNow.' },
  { name: 'rangeRatio', unit: 'ratio', scale: 1, clamp: [0, 2], about: 'Distance from the waypoint to the target / range of the weapon that would fire.' },
  { name: 'damageShare', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Damage this action can deal to the target within the horizon / target health (0 without a shot).' },
  { name: 'timeToShot', unit: 's', scale: 2, clamp: [0, 1], about: 'Time until the first shot could land (travel + cooldown); the clamp (2 s) means never.' },
  { name: 'targetThreat', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Damage the target alone would deal at the waypoint over the horizon / own health.' },
  { name: 'exposureNow', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Damage nearby enemies with a lane would deal at the current position over the horizon / own health.' },
  { name: 'exposureDest', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Same, at the waypoint, ignoring any kill this action makes.' },
  { name: 'exposureRoute', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Damage expected while walking there; the target is left out where this action would already be shooting it.' },
  { name: 'threatCut', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Part of exposureDest removed because this action kills the target within the horizon.' },
  { name: 'coverDest', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Share of nearby enemy firepower in reach whose lane to the waypoint is blocked by terrain.' },
  { name: 'friendlyInLane', unit: 'flag', scale: 1, clamp: [0, 1], about: 'An ally stands in the lane from the waypoint to the target.' },
  { name: 'elevation', unit: 'u', scale: 2, clamp: [-1, 1], about: 'Waypoint height minus the target height.' },
  { name: 'farThreat', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Shared threat map: damage over the horizon from enemies beyond the nearby set whose reach covers the waypoint (no lane test) / own health.' },
  { name: 'isCurrent', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Same kind and waypoint (within 0.6 u) as the intent being executed. Anti-shuffle.' },
  { name: 'progress', unit: 'u', scale: 3, clamp: [-1, 1], about: 'How much closer the waypoint is to the target than the current position.' },
  { name: 'closingThreat', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: 'Nearby enemies with a lane to the waypoint but just out of reach: damage each could deal in the rest of the horizon after walking into reach (worst case, they charge) / own health.' },
  // Local advantage (v3). The observation only builds the strength map for weights that name strengthShare.
  { name: 'strengthShare', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Square-law local strength at the waypoint: own side (summed DPS × summed HP of every soldier, self included, who could fire on that point within the horizon of walking, no lane test) / both sides. 0.5 is an even fight, 0.8 is roughly two to one.' },
  { name: 'hpEdge', unit: 'hp', scale: 100, clamp: [-1, 1], about: 'Own health minus the health of the target (0 without a target).' },
  { name: 'routeProgress', unit: 'u', scale: 3, clamp: [-1, 1], about: 'How much nearer the waypoint is to a firing position than the current spot, measured along the walkable route (the team navigation field), so a step around a crater rim counts even when it does not shorten the straight line. 0 when the field is not ready.' },
  { name: 'stalled', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This action walks to the current waypoint and the walk there was just reported blocked (no closer for a while).' },
  { name: 'shotLead', unit: 's', scale: 1, clamp: [-1, 1], about: 'Who shoots first if this action is taken: the time until the target could hit the soldier at the waypoint (its cooldown, or when the walk enters its reach) minus the time until this action could hit the target, each capped at the horizon. Positive means the soldier fires first; 0 when neither can.' },
  // Survival (v4). The observation only proposes fallBack candidates for weights that name kindFallBack.
  { name: 'kindFallBack', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Fall back several units: behind a healthier ally (on the far side from the main threat), or back along the walkable route away from the enemy.' },
  { name: 'hpVsAllies', unit: 'hp', scale: 100, clamp: [-1, 1], about: 'Own health minus the mean health of nearby allies (0 with none), each capped at the standard maximum. Negative: more hurt than the soldiers around; the one who should step back.' },
  { name: 'screened', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Share of nearby enemies within reach of the waypoint (plus the horizon of walking) whose line to it passes a healthier ally standing in front: someone fresher takes the fire first.' },
  // Weapons and skills. Only measured for models with a skill (ai/skills); a soldier trained in a weapon also gets
  // copies of each firing option with its other carried weapons, so the skill can say which one to use.
  { name: 'wpnRifle', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This option fires the laser rifle.' },
  { name: 'wpnHeavy', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This option fires the heavy laser.' },
  { name: 'wpnSniper', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This option fires the sniper rifle.' },
  { name: 'wpnShotgun', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This option fires the shotgun.' },
  { name: 'wpnRocket', unit: 'flag', scale: 1, clamp: [0, 1], about: 'This option fires the rocket launcher.' },
  { name: 'autoWeapon', unit: 'flag', scale: 1, clamp: [0, 1], about: "The weapon is the game's own pick (the only choice untrained soldiers get); 0 on a trained soldier's alternative." },
  { name: 'trained', unit: 'flag', scale: 1, clamp: [0, 1], about: "The soldier is trained in this option's weapon (and the model carries that skill)." },
  { name: 'blastExtra', unit: 'soldiers', scale: 1, clamp: [0, 5], about: 'Firing options of a soldier carrying a rocket (whatever the option fires): enemies a rocket fired at the target from the waypoint would catch beyond the first. It bursts on the first soldier in its path (friend or foe), else on the target.' },
  { name: 'trainedRifle', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option: the soldier is trained in the laser rifle (carries it, and the model carries that skill).' },
  { name: 'trainedSniper', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option: the soldier is trained in the sniper rifle.' },
  { name: 'trainedShotgun', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option: the soldier is trained in the shotgun.' },
  { name: 'trainedRocket', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option: the soldier is trained in the rocket launcher.' },
  { name: 'blastAllies', unit: 'soldiers', scale: 1, clamp: [0, 3], about: 'Same rocket: allies (the shooter included, at the waypoint) caught in the blast. It hits friends too.' },
  // Commander layer (src/ai/commander.ts). Measured only for weights with a `commander` block; toLine candidates only
  // when they also name kindToLine. Each squad has a line (a depth short of the enemy front) its soldiers should hold.
  { name: 'kindToLine', unit: 'flag', scale: 1, clamp: [0, 1], about: "Walk straight toward the squad's line: forward when behind it, back when beyond it (up to 3 u)." },
  { name: 'squadOdds', unit: 'fraction', scale: 1, clamp: [0, 1], about: "The squad's square-law share of strength (DPS × HP) among everyone near it: 0.5 even, above favours us. 0.5 without a squad." },
  { name: 'lineOver', unit: 'u', scale: 3, clamp: [0, 1], about: "How far the waypoint lies beyond the squad's line, toward the enemy (0 when on or behind it)." },
  { name: 'lineProgress', unit: 'u', scale: 2, clamp: [-1, 1], about: "How much nearer the squad's line the waypoint is than the current spot (distance to the line now minus at the waypoint). Positive: closing on one's place in the line." },
  { name: 'squadPress', unit: 'flag', scale: 1, clamp: [0, 1], about: 'The squad is engaged with the odds in its favour (posture press).' },
  { name: 'squadFallBack', unit: 'flag', scale: 1, clamp: [0, 1], about: 'The squad is engaged and outgunned (posture fallBack): its line has dropped back out of enemy reach.' },
  // Deliberate cover (v7). coverSlot candidates are proposed only for weights that name kindCoverSlot. A slot is a cover
  // anchor (terrain.cover.anchors): the soldier walks to its protected point, hides (crouched behind low cover), peeks
  // when the weapon is ready (standing up, or stepping out to the side), fires and hides for the cooldown. On a slot
  // option, exposureDest is the duty-cycle mix of the peek and hidden poses, coverDest is the hidden pose's,
  // shotFromDest / damageShare / timeToShot come from the peek pose (damage scaled to the slower cycle).
  { name: 'kindCoverSlot', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Take a cover slot and fight from it: hide, peek and fire when ready, hide for the cooldown.' },
  { name: 'slotHidden', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Slot options: share of nearby enemy firepower in reach of the slot whose lane to the hidden pose is blocked (1 with none in reach).' },
  { name: 'slotFlank', unit: 'hp fraction', scale: 1, clamp: [0, 3], about: "Slot options: damage over the horizon from nearby enemies in (or walking into) reach of the slot from more than 50° off the side it protects / own health. The slot's blind side." },
  { name: 'slotDurability', unit: 'fraction', scale: 1, clamp: [0, 1], about: 'Slot options: hit points left on the cover object / its full hit points (rocks and indestructible cover: 1).' },
  { name: 'slotBlast', unit: 'soldiers', scale: 1, clamp: [0, 3], about: 'Slot options: enemies carrying a rocket with the slot in rocket reach. Low cover does not stop a blast.' },
  { name: 'slotCrowd', unit: 'soldiers', scale: 3, clamp: [0, 1], about: 'Slot options: allies within 2.5 u of the slot (one rocket catches them together).' },
  { name: 'coverIdle', unit: 's', scale: 3, clamp: [0, 1], about: "Every option: how long the soldier has held its current cover slot without firing (since the last shot or since it reached the slot; 0 when not in a slot). Rises while it hides with nothing to shoot." },
  { name: 'rocketIncoming', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option (cover models): an enemy rocket in flight is heading to burst within 3 u of the soldier.' },
  { name: 'tradeLoss', unit: 'share', scale: 1, clamp: [0, 1], about: 'Firing options (long-shot models, v7): how badly the exchange with the target goes over the horizon, max(0, its expected damage on us as a share of our hp - our expected damage on it as a share of its hp), both with hit chances (theirs at our exposed pose). A poor long shot from a peek against a sharper or better-sited gun scores high.' },
  { name: 'inSlot', unit: 'flag', scale: 1, clamp: [0, 1], about: 'Every option (cover models): the soldier is in (hiding or peeking at) a cover slot now.' },
  // Distance keeping (sniper-range). Measured only on trained soldiers' options.
  { name: 'nearestSpacing', unit: 'ratio', scale: 1, clamp: [0, 2], about: "Every option of a trained soldier: 3D distance from the waypoint to the nearest enemy on foot (any, seen or not) / the soldier's longest effective weapon range. Distance keeping from the closest enemy, not the aim target (sniper-range)." },
  { name: 'spacingNow', unit: 'ratio', scale: 1, clamp: [0, 2], about: 'Every option of a trained soldier: nearestSpacing at the current position (the same on every option), so a skill can weigh the spacing an option gains (nearestSpacing - spacingNow) only when the soldier is too close now.' },
  { name: 'nearestReach', unit: 'ratio', scale: 1, clamp: [0, 2], about: "Every option of a trained soldier: the effective range of the longest weapon carried by the enemy nearest the soldier now / the soldier's own longest effective range (0 with no enemy). Lets a skill set its spacing from the threat's reach rather than a fixed distance; clamp it in the skill to cap that spacing." },
];

export const FEATURE_INDEX = new Map(FEATURES.map((f, n) => [f.name, n]));
export const FEATURE_COUNT = FEATURES.length;
export type FeatureName = typeof FEATURES[number]['name'];

export const kindFeature = (kind: CandidateKind) => `kind${kind[0].toUpperCase()}${kind.slice(1)}`;
