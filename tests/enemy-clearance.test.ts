import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseLibrary, spawnMargin, type Level } from '../src/content.ts';
import { parseGameSettings } from '../src/game-settings.ts';
import { ArmyPreview, claimZones, deployArmy, enemyClearance, insideClearance, openingArmy, prepareMission, startPositions,
  zoneCapacity, type CountedSpawn, type SpawnZone } from '../src/mission.ts';
import { parseTuningDefaults } from '../src/tuning.ts';

const json = (name: string) => readFileSync(`content/${name}.json`, 'utf8');
const library = parseLibrary(json('library')), settings = parseGameSettings(json('game-settings'));
const tuning = parseTuningDefaults(json('tuning-defaults'));
const world = (level: Level, p: { x: number; z: number }) => ({ x: (p.x / 50 - 1) * level.width / 2, z: (p.z / 50 - 1) * level.length / 2 });

/**
 * Draws zones as a player would: starting from the player's side, each zone takes open ground outside the enemy
 * clearance (its radius capped at the nearest clearance edge, as the deploy screen does) until the whole army has a place.
 */
function drawZones(level: Level, preview: ArmyPreview, total: number) {
  const free = preview.freeNodes, circles = enemyClearance(level), home = world(level, level.spawn);
  const order = free.nodes.map((_, i) => i).sort((a, b) => Math.hypot(free.x[a] - home.x, free.z[a] - home.z) - Math.hypot(free.x[b] - home.x, free.z[b] - home.z));
  const zones: SpawnZone[] = [];
  let claimed = new Set<number>(), remaining = total;
  for (const i of order) {
    if (!remaining) break;
    if (claimed.has(free.nodes[i])) continue;
    const x = free.x[i], z = free.z[i];
    const limit = Math.min(6, ...circles.map(c => { const p = world(level, c); return Math.hypot(x - p.x, z - p.z) - c.radius; }));
    if (limit <= 0) continue;
    const count = Math.min(remaining, zoneCapacity(free, x, z, limit, claimed));
    if (!count) continue;
    zones.push({ x: (x / (level.width / 2) + 1) * 50, z: (z / (level.length / 2) + 1) * 50, radius: limit, count });
    claimed = claimZones(level, free, zones);
    remaining -= count;
  }
  return zones;
}

test('every published campaign mission deploys its full starting army outside the enemy clearance', () => {
  const campaigns = library.campaigns.filter(campaign => campaign.published);
  assert.ok(campaigns.length);
  for (const campaign of campaigns) for (const id of campaign.levels) {
    const level = library.levels.find(l => l.id === id)!, label = `${campaign.name} / ${level.name} (margin ${spawnMargin(level)})`;
    // Squads and truck crews ride along with the starting riflemen, as an army does after a few missions.
    const army = openingArmy({ ...campaign.army, trucks: Math.max(campaign.army.trucks, 9) }, level.seed, settings);
    const total = army.soldiers.length;
    const preview = new ArmyPreview(prepareMission(level, tuning, settings), army);
    assert.ok(preview.freeNodes.nodes.length >= total, `${label}: ${preview.freeNodes.nodes.length} legal nodes for ${total} soldiers`);
    const circles = enemyClearance(level);
    assert.ok(preview.freeNodes.x.every((x, i) => !insideClearance(level, x, preview.freeNodes.z[i], circles)), label);
    if (level.spawnMode === 'free') {
      const zones = drawZones(level, preview, total);
      assert.equal(zones.reduce((sum, zone) => sum + zone.count, 0), total, `${label}: drawn zones hold the whole army`);
      // The first zone is a named squad with its exact soldiers.
      zones[0] = { ...zones[0], soldierIds: army.soldiers.slice(0, zones[0].count).map(s => s.id), squadId: 'alpha', go: false };
      const spawn: CountedSpawn = { counts: [], zones };
      assert.equal(preview.show(spawn), total, label);
      assert.equal(preview.failure, undefined, label);
      const battle = deployArmy(prepareMission(level, tuning, settings), army, spawn);
      assert.equal(battle.sim.alive[0], total, label);
      assert.equal(battle.reserve.soldiers.length, 0, label);
      for (const [record] of battle.soldiers) {
        const i = battle.sim.byId.get(record)!;
        assert.ok(!insideClearance(level, battle.sim.x[i], battle.sim.z[i], circles), `${label}: soldier deployed inside the clearance`);
      }
      // Crews board their trucks once the clock runs (a tightly packed army may leave some on foot).
      for (let tick = 0; tick < 1200 && battle.sim.vehicles.pendingCrews; tick++) battle.sim.step();
      assert.ok(battle.trucks.size > 0, `${label}: truck crews deploy`);
    }
    // Preset starting positions (fixed and choice levels) each take the whole army.
    for (const [index] of startPositions(level).entries()) {
      const spawn = { counts: startPositions(level).map((_, n) => n === index ? total : 0), zones: [] };
      assert.equal(new ArmyPreview(prepareMission(level, tuning, settings), army).show(spawn), total, `${label}: start ${index + 1}`);
    }
  }
});
