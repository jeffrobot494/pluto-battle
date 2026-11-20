/**
 * The soldier model: a small MLP shared by every option and soldier. Same evaluator in Node and the browser.
 *
 * Weight file (ai/weights/*.json, format "pluto-soldier-mlp"):
 *   features: [{ name, scale, clamp }]         input order and scaling; names come from features.ts
 *   hidden:   { activation: 'relu', units: [{ name, bias, weights }] }
 *   output:   { activation: 'sigmoid', units: [{ name: 'danger' | 'kill', bias, weights }] }
 *   decision: { riskBands: [..], rule?, dangerWeight? }
 *     rule "bands" (default): lowest danger band first, then highest kill.
 *     rule "net": highest kill − dangerWeight × danger (bands are still reported, for reading traces).
 *   commander?: { squadSize?, margin?, ... }   opt into the commander layer (src/ai/commander.ts); unset settings default
 * `weights` is either a dense array (one number per input) or an object naming the non-zero inputs.
 * The content hash covers everything except `name` and `notes`.
 *
 * Skill file (ai/skills/*.json, format "pluto-soldier-skill"): an add-on for one weapon, attached to any weight file
 * with `withSkills`. It brings its own features and hidden units and adds to the outputs through its own units only, so
 * removing it removes exactly what it added. Its units should gate on `trained`, so untrained soldiers play as the base.
 *   { format, version: 1, name, weapon, notes?, features, hidden: { units }, output: { danger?: {unit: w}, kill?: {unit: w} } }
 */
import { FEATURE_INDEX } from './features.ts';
import { INFANTRY_ITEM_ID } from '../equipment.ts';
import { sha256 } from './sha256.ts';
import { commanderConfig, commanderHashed, type CommanderConfig } from './commander.ts';

export type Activation = 'relu' | 'tanh' | 'linear' | 'sigmoid';
interface UnitSpec { name: string; bias: number; weights: number[] | Record<string, number> }
export interface WeightFile {
  format: 'pluto-soldier-mlp'; version: 1; name: string; notes?: string | string[];
  features: { name: string; scale?: number; clamp?: [number, number]; unit?: string }[];
  hidden: { activation: Activation; units: UnitSpec[] };
  output: { activation: Activation; units: UnitSpec[] };
  decision: { riskBands: number[]; rule?: DecisionRule; dangerWeight?: number };
  /** Skills attached by `withSkills` (their units are already in hidden/output). */
  skills?: { name: string; weapon: string }[];
  /** The commander layer's settings; present = the model plays in squads (see commander.ts). */
  commander?: Partial<CommanderConfig>;
}
export interface SkillFile {
  format: 'pluto-soldier-skill'; version: 1; name: string; weapon: keyof typeof INFANTRY_ITEM_ID; notes?: string | string[];
  features: WeightFile['features'];
  hidden: { units: { name: string; bias: number; weights: Record<string, number> }[] };
  output: { danger?: Record<string, number>; kill?: Record<string, number> };
}
export type DecisionRule = 'bands' | 'net';

export interface Model {
  readonly name: string; readonly hash: string; readonly path?: string;
  readonly inputNames: string[]; readonly hiddenNames: string[]; readonly outputNames: string[];
  readonly inputs: number; readonly hiddenCount: number;
  /** Registry index (features.ts) of each model input. */
  readonly source: Int32Array;
  readonly scale: Float64Array; readonly min: Float64Array; readonly max: Float64Array;
  readonly w1: Float64Array; readonly b1: Float64Array; readonly w2: Float64Array; readonly b2: Float64Array;
  readonly hiddenActivation: Activation; readonly outputActivation: Activation;
  readonly riskBands: number[];
  readonly rule: DecisionRule; readonly dangerWeight: number;
  readonly dangerOutput: number; readonly killOutput: number;
  /** Weapons the attached skills cover (bit per INFANTRY_ITEM_ID); 0 without skills. */
  readonly skillWeapons: number;
  /** Commander settings (defaults filled in), or null: no commander. */
  readonly commander: CommanderConfig | null;
  readonly file: WeightFile;
}

const act = (a: Activation, v: number) => a === 'relu' ? (v > 0 ? v : 0) : a === 'tanh' ? Math.tanh(v) : a === 'sigmoid' ? 1 / (1 + Math.exp(-v)) : v;
const ACTIVATIONS = new Set(['relu', 'tanh', 'linear', 'sigmoid']);

function dense(unit: UnitSpec, names: string[], where: string): number[] {
  if (Array.isArray(unit.weights)) {
    if (unit.weights.length !== names.length) throw new Error(`${where}: ${unit.weights.length} weights for ${names.length} inputs`);
    return unit.weights.map(Number);
  }
  if (!unit.weights || typeof unit.weights !== 'object') throw new Error(`${where}: weights must be an array or an object`);
  const row = new Array(names.length).fill(0);
  for (const [k, v] of Object.entries(unit.weights)) {
    const n = names.indexOf(k);
    if (n < 0) throw new Error(`${where}: unknown input "${k}"`);
    row[n] = Number(v);
  }
  return row;
}

/** Validates a weight file and expands it to dense matrices. Throws with the first problem found. */
export function parseModel(data: unknown, path?: string): Model {
  const f = data as WeightFile, fail = (m: string) => { throw new Error(`Weights ${path ?? f?.name ?? ''}: ${m}`); };
  if (!f || f.format !== 'pluto-soldier-mlp' || f.version !== 1) fail('format must be "pluto-soldier-mlp", version 1');
  if (typeof f.name !== 'string' || !f.name) fail('needs a name');
  if (!Array.isArray(f.features) || !f.features.length) fail('features must be a non-empty list');
  const inputNames = f.features.map(x => x.name);
  if (new Set(inputNames).size !== inputNames.length) fail('duplicate feature names');
  const source = new Int32Array(inputNames.length), scale = new Float64Array(inputNames.length), min = new Float64Array(inputNames.length), max = new Float64Array(inputNames.length);
  f.features.forEach((x, n) => {
    const at = FEATURE_INDEX.get(x.name);
    if (at === undefined) fail(`unknown feature "${x.name}" (see src/ai/features.ts)`);
    source[n] = at!;
    scale[n] = x.scale ?? 1; [min[n], max[n]] = x.clamp ?? [-Infinity, Infinity];
    if (!(scale[n] > 0) || !(min[n] <= max[n])) fail(`feature ${x.name}: scale must be > 0 and clamp [min, max]`);
  });
  for (const layer of ['hidden', 'output'] as const) {
    const l = f[layer];
    if (!l || !ACTIVATIONS.has(l.activation) || !Array.isArray(l.units) || !l.units.length) fail(`${layer} needs an activation and units`);
  }
  const hiddenNames = f.hidden.units.map((u, n) => u.name || `h${n}`), outputNames = f.output.units.map(u => u.name);
  const dangerOutput = outputNames.indexOf('danger'), killOutput = outputNames.indexOf('kill');
  if (outputNames.length !== 2 || dangerOutput < 0 || killOutput < 0) fail('output must have exactly two units named "danger" and "kill"');
  const rows1 = f.hidden.units.map((u, n) => dense(u, inputNames, `hidden unit ${hiddenNames[n]}`));
  const rows2 = f.output.units.map((u, n) => dense(u, hiddenNames, `output unit ${outputNames[n]}`));
  const b1 = f.hidden.units.map(u => Number(u.bias ?? 0)), b2 = f.output.units.map(u => Number(u.bias ?? 0));
  for (const v of [...rows1.flat(), ...rows2.flat(), ...b1, ...b2]) if (!Number.isFinite(v)) fail('every weight and bias must be a finite number');
  const bands = f.decision?.riskBands;
  if (!Array.isArray(bands) || bands.some((b, n) => !(b > 0 && b < 1) || (n && b <= bands[n - 1]))) fail('decision.riskBands must be increasing numbers between 0 and 1');
  const rule = f.decision.rule ?? 'bands', dangerWeight = Number(f.decision.dangerWeight ?? 1);
  if (rule !== 'bands' && rule !== 'net') fail('decision.rule must be "bands" or "net"');
  if (rule === 'net' && !(dangerWeight > 0 && Number.isFinite(dangerWeight))) fail('decision.dangerWeight must be a positive number');
  let skillWeapons = 0;
  for (const s of f.skills ?? []) {
    const w = INFANTRY_ITEM_ID[s.weapon as keyof typeof INFANTRY_ITEM_ID];
    if (w === undefined) fail(`skill ${s.name}: unknown weapon "${s.weapon}"`);
    skillWeapons |= 1 << w;
  }
  let commander: CommanderConfig | null = null;
  if (f.commander !== undefined) { try { commander = commanderConfig(f.commander); } catch (e) { fail((e as Error).message); } }
  // The rule, skills and commander join the hash only when present, so older weight files keep their hashes.
  const canonical = JSON.stringify({
    features: f.features.map((x, n) => [x.name, scale[n], min[n], max[n]]),
    hidden: [f.hidden.activation, rows1, b1], output: [f.output.activation, outputNames, rows2, b2], riskBands: bands,
    ...(rule === 'net' ? { rule, dangerWeight } : {}),
    ...(f.skills?.length ? { skills: f.skills.map(s => [s.name, s.weapon]) } : {}),
    ...(commander ? { commander: commanderHashed(commander) } : {}),
  });
  return {
    name: f.name, hash: sha256(canonical), path, inputNames, hiddenNames, outputNames, inputs: inputNames.length, hiddenCount: hiddenNames.length,
    source, scale, min, max,
    w1: Float64Array.from(rows1.flat()), b1: Float64Array.from(b1), w2: Float64Array.from(rows2.flat()), b2: Float64Array.from(b2),
    hiddenActivation: f.hidden.activation, outputActivation: f.output.activation, riskBands: bands.slice(), rule, dangerWeight, dangerOutput, killOutput, skillWeapons, commander, file: f,
  };
}

/**
 * Attaches skills to a weight file: their features join the inputs, their units join the hidden layer (named
 * "skill/unit"), and their output weights add to danger and kill. Base units are untouched.
 */
export function withSkills(base: WeightFile, skills: SkillFile[]): WeightFile {
  if (!skills.length) return base;
  const features = base.features.map(x => ({ ...x })), units = base.hidden.units.map(u => ({ ...u }));
  const output = base.output.units.map(u => ({ ...u, weights: Array.isArray(u.weights) ? Object.fromEntries(u.weights.map((w, n) => [base.hidden.units[n].name || `h${n}`, w])) : { ...u.weights } }));
  const attached = [...(base.skills ?? [])];
  for (const s of skills) {
    const where = `skill ${s?.name ?? ''}`;
    if (!s || s.format !== 'pluto-soldier-skill' || s.version !== 1) throw new Error(`${where}: format must be "pluto-soldier-skill", version 1`);
    if (!(s.weapon in INFANTRY_ITEM_ID)) throw new Error(`${where}: unknown weapon "${s.weapon}"`);
    if (attached.some(a => a.name === s.name)) throw new Error(`${where}: attached twice`);
    for (const x of s.features) {
      const have = features.find(y => y.name === x.name);
      if (!have) features.push({ ...x });
      else if ((have.scale ?? 1) !== (x.scale ?? 1) || JSON.stringify(have.clamp) !== JSON.stringify(x.clamp)) throw new Error(`${where}: feature ${x.name} is scaled differently from the base`);
    }
    for (const u of s.hidden.units) units.push({ ...u, name: `${s.name}/${u.name}` });
    for (const o of output) for (const [k, v] of Object.entries(s.output[o.name as 'danger' | 'kill'] ?? {})) {
      if (!s.hidden.units.some(u => u.name === k)) throw new Error(`${where}: output ${o.name} names unknown unit "${k}"`);
      (o.weights as Record<string, number>)[`${s.name}/${k}`] = v;
    }
    attached.push({ name: s.name, weapon: s.weapon });
  }
  return { ...base, name: `${base.name}+${skills.map(s => s.name).join('+')}`, features, hidden: { ...base.hidden, units }, output: { ...base.output, units: output }, skills: attached };
}

/** Scales raw registry-ordered features into the model's input order. */
export function scaleInputs(m: Model, raw: ArrayLike<number>, out: Float64Array) {
  for (let n = 0; n < m.inputs; n++) {
    const v = raw[m.source[n]] / m.scale[n];
    out[n] = v < m.min[n] ? m.min[n] : v > m.max[n] ? m.max[n] : v;
  }
  return out;
}

/** Runs the network on scaled inputs; fills `hidden` (activations) and returns [danger, kill]. */
export function evaluateModel(m: Model, x: ArrayLike<number>, hidden: Float64Array, out: Float64Array) {
  const n = m.inputs, h = m.hiddenCount;
  for (let u = 0; u < h; u++) {
    let s = m.b1[u];
    for (let k = 0, o = u * n; k < n; k++) s += m.w1[o + k] * x[k];
    hidden[u] = act(m.hiddenActivation, s);
  }
  for (let u = 0; u < 2; u++) {
    let s = m.b2[u];
    for (let k = 0, o = u * h; k < h; k++) s += m.w2[o + k] * hidden[k];
    out[u] = act(m.outputActivation, s);
  }
  return out;
}

/** The decision score: higher wins. Under "bands" this is for display (kill − band); the rule itself compares band, then kill. */
export function decisionScore(m: Model, danger: number, kill: number) {
  return m.rule === 'net' ? kill - m.dangerWeight * danger : kill - riskBand(m, danger);
}

/** Index of the risk band a danger estimate falls in (0 = safest). */
export function riskBand(m: Model, danger: number) {
  let b = 0;
  while (b < m.riskBands.length && danger >= m.riskBands[b]) b++;
  return b;
}
