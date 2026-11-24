/**
 * Replays of level-editor missions. A mission is built from its level, the army that deployed and where (createMission),
 * not from the sandbox's seed and tuning, so it needs its own header. Events are the same as sandbox replays.
 */
import { COMBAT_VERSION } from './projectiles.ts';
import type { Level } from './content.ts';
import type { GameSettings } from './game-settings.ts';
import type { MissionArmy, PlayerSpawn } from './mission.ts';
import type { BattleReplay } from './replay.ts';
import type { TuningDefaults } from './tuning.ts';
import { deployArmy, prepareMission } from './mission.ts';
import { MissionAttempt, type AttemptRules } from './mission-attempt.ts';
import { ReplayPlayer } from './replay.ts';
import { parseModel, type Model, type WeightFile } from './ai/model.ts';

export interface MissionReplayHeader {
  combatVersion?: number;
  version: 1 | 2; kind: 'mission';
  rules?: AttemptRules;
  level: Level; army: MissionArmy; spawn: PlayerSpawn; settings: GameSettings; tuning: TuningDefaults;
  /** Every soldier model the mission looked up, with its weight file, so playback never depends on what is bundled now. */
  models: { name: string; skills: boolean; hash: string; file: WeightFile }[];
  recordedAt: string; screen: { width: number; height: number };
}
export type MissionReplay = BattleReplay<MissionReplayHeader>;

export function isMissionReplay(data: unknown): data is MissionReplay {
  const r = data as MissionReplay;
  return !!r && r.header?.kind === 'mission' && r.header.combatVersion === COMBAT_VERSION && (r.header.version === 1 || r.header.version === 2 && !!r.header.rules) && !!r.header.level && !!r.header.army
    && Array.isArray(r.header.models) && Array.isArray(r.events) && Number.isInteger(r.endTick);
}

export function rebuildMissionReplay(replay: MissionReplay) {
  const { level, army, spawn, settings, tuning, rules } = replay.header;
  const battle = deployArmy(prepareMission(level, tuning, settings), army, spawn, { settings, model: replayedModels(replay.header) }, rules?.nextTruck);
  const attempt = rules ? new MissionAttempt(battle, army, rules) : undefined;
  const player = new ReplayPlayer(replay, battle.sim, () => {});
  return { ...battle, attempt, player };
}

/** Wraps a model lookup so every model it hands out is listed in `models` (for the replay header). */
export function recordingModels(lookup: (name: string, skills: boolean) => Model | null, models: MissionReplayHeader['models']) {
  return (name: string, skills: boolean) => {
    const model = lookup(name, skills);
    if (model && !models.some(m => m.name === name && m.skills === skills)) models.push({ name, skills, hash: model.hash, file: model.file });
    return model;
  };
}

/** The recorded models, parsed from the replay's own weight files. */
export function replayedModels(header: MissionReplayHeader) {
  const parsed = new Map<string, Model>();
  return (name: string, skills: boolean) => {
    const key = `${name}|${skills}`, entry = header.models.find(m => m.name === name && m.skills === skills);
    if (!entry) return null;
    let model = parsed.get(key);
    if (!model) parsed.set(key, model = parseModel(entry.file, `replay:${name}`));
    return model;
  };
}

/** Name for a saved mission replay (the dev server accepts only word characters, dots and dashes). */
export function missionReplayName(replay: MissionReplay) {
  const slug = replay.header.level.name.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'level';
  return `pluto-mission-${slug}-${replay.header.recordedAt.replace(/[:.]/g, '-')}.json`;
}
