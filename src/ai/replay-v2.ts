/**
 * Replay format v2: a scenario run. Everything needed to re-run it exactly travels with it: the scenario, seed,
 * settings, simulation revision, controllers and the full weight file (with its content hash). Checkpoint hashes
 * every 60 ticks detect drift; the decision trace (same file or alongside) links by tick and soldier id.
 * Each replay also carries a combat version; hitscan-era recordings are incompatible.
 */
import { COMBAT_VERSION } from '../projectiles.ts';
import type { Scenario, Scorecard, ControllerKind, Role } from './scenario.ts';
import type { ScenarioRun } from './scenario.ts';
import type { Model, WeightFile } from './model.ts';
import type { TraceExport } from './trace.ts';
import type { TuningValues } from '../tuning.ts';

export interface ScenarioReplay {
  version: 2; kind: 'scenario'; combatVersion?: number;
  scenario: Scenario; seed: number; settings: TuningValues; revision: string;
  controllers: Record<Role, ControllerKind>;
  weights: { name: string; hash: string; path?: string; file: WeightFile } | null;
  /** Head-to-head runs: the opponent role's own weights (otherwise both roles use `weights`). */
  opponentWeights?: { name: string; hash: string; path?: string; file: WeightFile };
  decisionInterval: number;
  checkpoints: { tick: number; hash: number }[];
  endTick: number; result: string;
  /** Optional embedded trace (the runner writes it next to the replay as trace.json and embeds it here too). */
  trace?: TraceExport;
  scorecard?: Scorecard;
}

export function recordScenarioReplay(scenario: Scenario, config: { candidate: ControllerKind; opponent: ControllerKind; model?: Model; opponentModel?: Model }, run: ScenarioRun, revision: string, extras: { trace?: TraceExport; scorecard?: Scorecard; decisionInterval?: number } = {}): ScenarioReplay {
  const usesModel = config.candidate === 'model' || config.opponent === 'model';
  return {
    version: 2, kind: 'scenario', combatVersion: COMBAT_VERSION, scenario, seed: scenario.seed, settings: { ...run.sim.tuning }, revision,
    controllers: { candidate: config.candidate, opponent: config.opponent },
    weights: usesModel && config.model ? { name: config.model.name, hash: config.model.hash, path: config.model.path, file: config.model.file } : null,
    ...(config.opponent === 'model' && config.opponentModel ? { opponentWeights: { name: config.opponentModel.name, hash: config.opponentModel.hash, path: config.opponentModel.path, file: config.opponentModel.file } } : {}),
    decisionInterval: extras.decisionInterval ?? 12,
    checkpoints: run.checkpoints.slice(), endTick: run.sim.tick, result: run.sim.result,
    trace: extras.trace, scorecard: extras.scorecard,
  };
}

export const isScenarioReplay = (data: unknown): data is ScenarioReplay =>
  !!data && typeof data === 'object' && (data as ScenarioReplay).version === 2 && (data as ScenarioReplay).kind === 'scenario' && (data as ScenarioReplay).combatVersion === COMBAT_VERSION && !!(data as ScenarioReplay).scenario;
