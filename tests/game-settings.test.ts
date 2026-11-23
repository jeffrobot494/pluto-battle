import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { parseModel, withSkills } from '../src/ai/model.ts';
import { WEAPON_ID } from '../src/config.ts';
import { parseLibrary, sampleLibrary } from '../src/content.ts';
import { BUILT_IN_PROFILE, clampRank, defaultGameSettings, deleteProfile, parseGameSettings, profileUses, rankOf,
  type GameSettings } from '../src/game-settings.ts';
import { createMission, missionResult, openingArmy, type MissionAi } from '../src/mission.ts';
import { stateHash } from '../src/replay.ts';
import { ALL_SKILLS } from '../src/simulation.ts';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const skills = readdirSync('ai/skills').map(name => json(`ai/skills/${name}`));
const model = (name: string, skilled: boolean) =>
  parseModel(skilled ? withSkills(json(`ai/weights/${name}.json`), skills) : json(`ai/weights/${name}.json`), name);

function settingsWith(): GameSettings {
  const settings = defaultGameSettings();
  settings.profiles.push({ id: 'v4-plain', name: 'Recruit', model: 'v4', skills: false }, { id: 'v4-skilled', name: 'Veteran', model: 'v4', skills: true });
  settings.ranks = settings.ranks.slice(0, 3);
  settings.ranks[1].profile = 'v4-plain';
  settings.ranks[2].profile = 'v4-skilled';
  return settings;
}

function run(level = sampleLibrary().levels[0], settings?: GameSettings, ranks = [1]) {
  level.testArmy.count = 12; level.groups.forEach(group => { group.count = 8; });
  const army = openingArmy(level.testArmy, level.seed);
  army.soldiers.forEach((soldier, i) => { soldier.level = ranks[i % ranks.length]; });
  const ai: MissionAi | undefined = settings && { settings, model };
  return { ...createMission(level, army, level.spawn, ai), army };
}

test('game settings: missing settings give the defaults, saved ones round-trip, damaged ones are refused', () => {
  const defaults = parseGameSettings(null);
  assert.deepEqual(defaults, defaultGameSettings());
  assert.equal(defaults.ranks.length, 10);
  assert.ok(defaults.ranks.every(rank => rank.profile === BUILT_IN_PROFILE));
  const settings = settingsWith();
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)), settings);
  const { touchControlStyles, ...olderSettings } = settings;
  assert.deepEqual(touchControlStyles, { mobile: 'tap-to-scale', desktop: 'tap-to-hold' });
  assert.deepEqual(parseGameSettings(JSON.stringify(olderSettings)), settings);
  const legacy = parseGameSettings(JSON.stringify({ ...olderSettings, touchControlStyle: 'tap-to-hold' }));
  assert.deepEqual(legacy.touchControlStyles, { mobile: 'tap-to-hold', desktop: 'tap-to-hold' });
  settings.touchControlStyles = { mobile: 'tap-to-hold', desktop: 'tap-to-scale' };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)), settings);
  settings.touchControlStyles = { mobile: 'just-tap', desktop: 'tap-to-scale' };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)), settings);
  settings.justTapAbilities = { smokeRadius: 3.5, smokeDuration: 12.5, plasmaDamage: 0, reinforceCount: 12 };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)), settings);
  assert.throws(() => parseGameSettings(JSON.stringify({ ...olderSettings, touchControlStyle: 'unknown' })));
  assert.throws(() => parseGameSettings(JSON.stringify({ ...settings, touchControlStyles: { mobile: 'tap-to-scale', desktop: 'unknown' } })));
  const broken = (change: (s: GameSettings) => void) => { const s = settingsWith(); change(s); return JSON.stringify(s); };
  assert.throws(() => parseGameSettings(broken(s => { s.ranks[0].profile = 'gone'; })));
  assert.throws(() => parseGameSettings(broken(s => { s.ranks = []; })));
  assert.throws(() => parseGameSettings(broken(s => { s.profiles = s.profiles.slice(1); })));
  assert.throws(() => parseGameSettings(broken(s => { s.profiles[0].model = 'v4'; })));
  assert.throws(() => parseGameSettings(broken(s => { s.justTapAbilities = { teleportRadius: 0 }; })), /Teleport radius/);
  assert.throws(() => parseGameSettings(broken(s => { s.justTapAbilities = { reinforceCount: 2.5 }; })), /Reinforcement soldiers/);
  assert.throws(() => parseGameSettings('{'));
});

test('Armory prices round-trip with free unlocks and reject invalid credit amounts', () => {
  const settings = defaultGameSettings();
  settings.armoryPrices = { plasma: 240, smoke: 0, teleport: 99999, reinforce: 75 };
  assert.deepEqual(parseGameSettings(JSON.stringify(settings)), settings);
  for (const value of [-1, 1.5, 100000, '100', null]) {
    assert.throws(() => parseGameSettings(JSON.stringify({ ...settings, armoryPrices: { smoke: value } })), /Armory price/);
  }
  for (const value of [null, [], 100]) {
    assert.throws(() => parseGameSettings(JSON.stringify({ ...settings, armoryPrices: value })), /Armory prices/);
  }
});

test('libraries saved before enemy AI profiles still load, and levels keep their profile', () => {
  const library = sampleLibrary();
  assert.deepEqual(parseLibrary(JSON.stringify(library)), library);
  library.levels[0].enemyProfile = 'v4-skilled';
  assert.equal(parseLibrary(JSON.stringify(library)).levels[0].enemyProfile, 'v4-skilled');
  library.levels[0].enemyProfile = 'not an id!' as string;
  assert.throws(() => parseLibrary(JSON.stringify(library)));
});

test('deleting a profile reports its users and moves them to the built-in profile', () => {
  const settings = settingsWith(), library = sampleLibrary();
  library.levels[1].enemyProfile = 'v4-skilled';
  assert.deepEqual(profileUses(settings, library, 'v4-skilled'), { ranks: ['Rank 3'], levels: [library.levels[1].name] });
  deleteProfile(settings, library, 'v4-skilled');
  assert.deepEqual(settings.ranks.map(rank => rank.profile), [BUILT_IN_PROFILE, 'v4-plain', BUILT_IN_PROFILE]);
  assert.equal(library.levels[1].enemyProfile, undefined);
  deleteProfile(settings, library, BUILT_IN_PROFILE);
  assert.ok(settings.profiles.some(p => p.id === BUILT_IN_PROFILE));
  assert.doesNotThrow(() => parseGameSettings(JSON.stringify(settings)));
});

test('missions with default settings play exactly as missions without settings', () => {
  const plain = run(undefined, undefined, [1, 5, 10]), defaults = run(undefined, defaultGameSettings(), [1, 5, 10]);
  assert.equal(defaults.sim.infantryController, null);
  for (let i = 0; i < 200; i++) { plain.sim.step(); defaults.sim.step(); }
  assert.equal(stateHash(defaults.sim), stateHash(plain.sim));
});

test('missions give player soldiers their rank profile and enemies the level profile, deterministically', () => {
  const settings = settingsWith(), level = () => { const l = sampleLibrary().levels[0]; l.enemyProfile = 'v4-plain'; return l; };
  const first = run(level(), settings, [1, 2, 3, 7]);
  const { sim, soldiers } = first;
  for (let i = 0; i < sim.used; i++) {
    const record = soldiers.get(sim.id[i]);
    if (!record) { assert.equal(sim.controlled[i], 1); assert.equal(sim.skills[i], 0); continue; }
    const profile = rankOf(settings, record.level).profile; // rank 7 is above the cap of 3: the top rank
    assert.equal(sim.controlled[i], profile === BUILT_IN_PROFILE ? 0 : 1, `rank ${record.level}`);
    assert.equal(sim.skills[i], profile === 'v4-skilled' ? ALL_SKILLS : 0, `rank ${record.level}`);
  }
  // A missing profile (deleted since the level was saved) is the built-in behaviour.
  const orphan = sampleLibrary().levels[0]; orphan.enemyProfile = 'deleted';
  const fallback = run(orphan, settings, [1]).sim;
  for (let i = 0; i < fallback.used; i++) assert.equal(fallback.controlled[i], 0);
  const second = run(level(), settings, [1, 2, 3, 7]).sim;
  for (let i = 0; i < 150; i++) { sim.step(); second.step(); }
  assert.equal(stateHash(sim), stateHash(second));
});

test('weapon skills follow weapons issued mid-mission', () => {
  const settings = settingsWith(), { sim, soldiers } = run(undefined, settings, [3]);
  const [id] = soldiers.keys(), slot = sim.byId.get(id)!;
  assert.equal(sim.skills[slot], ALL_SKILLS);
  assert.equal(sim.inventory[slot] & (1 << WEAPON_ID.sniper), 0);
  sim.queue({ type: 'upgrade', ids: [id], weapon: WEAPON_ID.sniper });
  sim.flushCommands();
  assert.ok(sim.skills[slot] & sim.inventory[slot] & (1 << WEAPON_ID.sniper), 'the new sniper rifle is a trained weapon');
});

test('promotion stops at the rank cap, and starting ranks are clamped to it', () => {
  const settings = settingsWith(), level = sampleLibrary().levels[0];
  level.testArmy.count = 6; level.testArmy.level = 9;
  const army = openingArmy(level.testArmy, level.seed, settings);
  assert.ok(army.soldiers.every(soldier => soldier.level === 3));
  army.soldiers[0].level = 1;
  const { sim, soldiers } = createMission(level, army, level.spawn, { settings, model });
  for (let i = 0; i < sim.used; i++) if (sim.team[i] === 1) sim.damage(sim.id[i], 1000);
  sim.step();
  const result = missionResult(sim, soldiers, 0, 0, 0, settings);
  assert.deepEqual(result.army.soldiers.map(soldier => soldier.level), [2, 3, 3, 3, 3, 3]);
  assert.equal(clampRank(settings, 10), 3);
  assert.equal(clampRank(defaultGameSettings(), 10), 10);
});

test('the game settings shipped with the game are valid', () => {
  assert.doesNotThrow(() => parseGameSettings(readFileSync('content/game-settings.json', 'utf8')));
});
