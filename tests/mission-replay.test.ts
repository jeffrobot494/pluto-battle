import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { parseModel, withSkills } from '../src/ai/model.ts';
import { WEAPON_ID } from '../src/config.ts';
import { sampleLibrary } from '../src/content.ts';
import { defaultGameSettings } from '../src/game-settings.ts';
import { createMission, openingArmy } from '../src/mission.ts';
import { isMissionReplay, recordingModels, replayedModels, type MissionReplayHeader } from '../src/mission-replay.ts';
import { ReplayPlayer, ReplayRecorder, stateHash, validReplay } from '../src/replay.ts';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const skills = readdirSync('ai/skills').map(name => json(`ai/skills/${name}`));
const bundled = (name: string, skilled: boolean) =>
  parseModel(skilled ? withSkills(json(`ai/weights/${name}.json`), skills) : json(`ai/weights/${name}.json`), name);

test('a recorded mission replays in sync, purchases included, from its own header', () => {
  const settings = defaultGameSettings();
  settings.profiles.push({ id: 'v4-skilled', name: 'Veteran', model: 'v4', skills: true });
  settings.ranks[0].profile = 'v4-skilled';
  const level = sampleLibrary().levels[0];
  level.testArmy.count = 14; level.groups.forEach(group => { group.count = 8; });
  const army = openingArmy(level.testArmy, level.seed, settings);
  const header: MissionReplayHeader = {
    version: 1, kind: 'mission', ...structuredClone({ level, army, spawn: level.spawn, settings, tuning: {} }), models: [],
    recordedAt: '2026-11-13T00:00:00.000Z', screen: { width: 800, height: 600 },
  };
  const live = createMission(level, army, level.spawn, { settings, model: recordingModels(bundled, header.models) });
  assert.ok(header.models.some(m => m.name === 'v4' && m.skills), 'the mission recorded the model it used');
  const recorder = new ReplayRecorder(header, live.sim);
  for (let tick = 0; tick < 240; tick++) {
    if (tick === 30) { live.sim.queue({ type: 'upgrade', ids: [...live.soldiers.keys()].slice(0, 3), weapon: WEAPON_ID.sniper }); live.sim.flushCommands(); }
    if (tick === 60) {
      // Beside a player soldier (the enemy deploys first, so slot 0 is a Sectoid).
      const slot = live.sim.byId.get([...live.soldiers.keys()][0])!;
      live.sim.queue({ type: 'deployTrucks', teams: 1, x: live.sim.x[slot], z: live.sim.z[slot], radius: 12, limit: 1 }); live.sim.flushCommands();
    }
    live.sim.step();
  }
  const replay = JSON.parse(JSON.stringify(recorder.finish()));
  assert.ok(isMissionReplay(replay) && !validReplay(replay), 'mission replays are told apart from sandbox replays');

  const h = structuredClone(replay.header);
  const again = createMission(h.level, h.army, h.spawn, { settings: h.settings, model: replayedModels(h) }, h.tuning);
  const player = new ReplayPlayer(replay, again.sim, () => {});
  while (again.sim.tick < player.endTick) again.sim.step();
  assert.ok(player.checkedHashes > 0);
  assert.equal(player.desyncTick, null);
  assert.equal(stateHash(again.sim), stateHash(live.sim));
  assert.ok(live.sim.vehicles.totalDeployed > 0, 'the bought truck deployed');
  assert.equal(again.sim.vehicles.totalDeployed, live.sim.vehicles.totalDeployed);
});
