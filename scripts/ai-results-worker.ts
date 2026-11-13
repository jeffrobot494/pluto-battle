// Worker thread for scripts/ai-results.ts: runs one sweep battle per message and posts the result back.
import { parentPort } from 'node:worker_threads';
import { loadModel } from '../src/ai/model-file.ts';
import { runBattle, type BattleSpec } from '../src/ai/sweep.ts';
import type { Model } from '../src/ai/model.ts';

export interface Job extends Omit<BattleSpec, 'candidate' | 'opponent'> { id: number; candidate: string; opponent: string | null | 'self' }

const models = new Map<string, Promise<Model>>();
const model = (path: string) => { let m = models.get(path); if (!m) models.set(path, m = loadModel(path)); return m; };

parentPort!.on('message', async (job: Job) => {
  try {
    const candidate = await model(job.candidate);
    const opponent = job.opponent === 'self' ? 'self' : job.opponent === null ? null : await model(job.opponent);
    parentPort!.postMessage({ id: job.id, result: runBattle({ ...job, candidate, opponent }) });
  } catch (error) {
    parentPort!.postMessage({ id: job.id, error: error instanceof Error ? error.stack ?? error.message : String(error) });
  }
});
