/**
 * Developer console: type commands to give credits, unlock everything, jump progress around, win battles, and keep
 * or snapshot the dev save. Open it with the ` (backtick) key or the small >_ button in the bottom-left corner.
 *
 * Release builds never contain it: frontend.ts imports this module only inside `if (import.meta.env.DEV)`, which Vite
 * replaces with `if (false)` and drops, and `npm run build` fails if the marker below shows up in dist
 * (scripts/check-release-build.mjs).
 */
import { campaignStatus } from '../campaign-progress.ts';
import { decodeCampaign, resetProfile, type CampaignContent, type CampaignSave } from '../campaign.ts';
import { rankCap } from '../game-settings.ts';
import { hints } from '../hints.ts';
import type { BattleSimulation } from '../simulation.ts';
import {
  completeCampaigns, everything, fillStock, findCampaigns, freeRecruits, reopenCampaigns, setCredits, setRanks,
  unlockEverything, DEV_CREDITS, DEV_STOCK,
} from './cheats.ts';
import { deleteSnapshot, persisting, readSnapshot, setPersisting, snapshotNames, writeSnapshot } from './dev-save.ts';

/** scripts/check-release-build.mjs fails the build if this string reaches dist. */
export const DEV_CONSOLE_MARKER = 'pluto-dev-console-v1';

export interface DevConsoleHost {
  content: CampaignContent;
  /** The live save (not a frozen snapshot). */
  save(): CampaignSave;
  /** The frontend screen, e.g. 'home', 'campaign', 'armory', 'mission'. */
  screen(): string;
  /** Commits a change to the save through the normal store and redraws the menus. */
  apply(update: (save: CampaignSave) => CampaignSave): Promise<void>;
}

interface Command {
  usage: string; help: string;
  run(args: string[]): string | Promise<string>;
}

/** Screens where editing the save is safe: battles, results and the squad hangar hold their own copy of the army. */
const EDITABLE_SCREENS = ['home', 'campaign', 'armory'];
const QUICK = ['all', 'credits +10000', 'win', 'lose', 'status', 'campaigns', 'help'];

/** "5000", "+5k", "-2.5m" → { value, relative } */
function amount(text: string | undefined) {
  const match = text?.trim().toLowerCase().match(/^([+-]?)(\d+(?:\.\d+)?)([km]?)$/);
  if (!match) throw new Error(`"${text ?? ''}" is not a number (examples: 5000, +5k, -200, 1m).`);
  const value = Math.round(Number(match[2]) * (match[3] === 'k' ? 1e3 : match[3] === 'm' ? 1e6 : 1));
  return { value: match[1] === '-' ? -value : value, relative: match[1] !== '' };
}

type MissionHandle = { sim: BattleSimulation; deploying: boolean; result?: unknown };
const mission = () => (window as unknown as { __mission?: MissionHandle }).__mission;

/** Repeatedly destroys every soldier and vehicle of `team` (walker crews eject first) until none are left. */
function wipeTeam(team: 0 | 1) {
  const handle = mission();
  if (!handle) throw new Error('No battle is running.');
  if (handle.deploying) throw new Error('Deploy your troops first.');
  const strike = () => {
    const sim = handle.sim, fleet = sim.vehicles;
    for (let v = 0; v < fleet.count; v++) if (fleet.team[v] === team && fleet.hp[v] > 0) fleet.queueDamage(v, 1e9, -1, undefined, 'explosive');
    for (let i = 0; i < sim.used; i++) if (sim.team[i] === team && sim.hp[i] > 0) sim.damage(sim.id[i], 1e9);
    return sim.alive[team] === 0;
  };
  strike();
  let tries = 0;
  const timer = setInterval(() => { if (mission() !== handle || strike() || ++tries > 40) clearInterval(timer); }, 150);
  return team === 1 ? 'Destroying every Sectoid…' : 'Destroying every Plutonian…';
}

export function mountDevConsole(host: DevConsoleHost) {
  const settings = host.content.settings;
  const edit = async (update: (save: CampaignSave) => CampaignSave) => {
    const screen = host.screen();
    if (!EDITABLE_SCREENS.includes(screen)) throw new Error(`Save edits work from the home, campaign or Armory menus, not "${screen}" (its army is a separate copy). Battle commands: win, lose.`);
    await host.apply(update);
  };
  const summary = () => {
    const save = host.save();
    return `${save.army.credits.toLocaleString()} credits · ${save.army.soldiers.length} soldiers`;
  };

  const commands: Record<string, Command> = {
    help: { usage: 'help [command]', help: 'List commands, or explain one.', run: ([name]) => {
      if (name) { const command = commands[name]; if (!command) throw new Error(`Unknown command "${name}".`); return `${command.usage}\n  ${command.help}`; }
      return Object.values(commands).map(command => `${command.usage.padEnd(30)} ${command.help}`).join('\n');
    } },
    status: { usage: 'status', help: 'Credits, army, unlocks, campaigns and where you are.', run: () => {
      const save = host.save();
      return [summary(),
        `unlocked: ${[...save.equipment, ...save.abilities].join(', ') || 'nothing'}`,
        `stock: ${Object.entries(save.equipmentStock ?? {}).map(([id, n]) => `${id} ${n}`).join(', ') || 'none'}`,
        `completed: ${save.completed.join(', ') || 'none'}`,
        `screen: ${host.screen()} · persist: ${persisting() ? 'on' : 'off'}`].join('\n');
    } },
    all: { usage: 'all', help: `Unlock everything: ${DEV_CREDITS.toLocaleString()} credits, every item/vehicle/ability, ${DEV_STOCK} of each item in stock, top rank. Campaigns stay playable.`,
      run: async () => { await edit(save => everything(save, settings)); return `Everything unlocked. ${summary()}`; } },
    credits: { usage: 'credits [n | +n | -n]', help: 'Show, set, or add to campaign credits. 5k and 1m work.', run: async ([text]) => {
      if (text === undefined) return summary();
      const { value, relative } = amount(text);
      await edit(save => setCredits(save, Math.max(0, relative ? save.army.credits + value : value)));
      return summary();
    } },
    unlock: { usage: 'unlock', help: 'Unlock every squad item, vehicle and Armory ability.',
      run: async () => { await edit(unlockEverything); return 'All items, vehicles and abilities unlocked.'; } },
    stock: { usage: `stock [n=${DEV_STOCK}]`, help: 'Put n of every squad item into stock for the squad hangar.', run: async ([text]) => {
      const count = text ? amount(text).value : DEV_STOCK;
      await edit(save => fillStock(save, count)); return `Stock: ${count} of each item.`;
    } },
    recruit: { usage: 'recruit [n]', help: 'Free level-one soldiers (default: fill to the army cap).', run: async ([text]) => {
      await edit(save => freeRecruits(save, text ? amount(text).value : Number.MAX_SAFE_INTEGER, settings)); return summary();
    } },
    rank: { usage: 'rank <n | max>', help: `Set every soldier's rank (1–${rankCap(settings)}).`, run: async ([text]) => {
      if (!text) throw new Error('Usage: rank <n | max>');
      const level = text === 'max' ? rankCap(settings) : amount(text).value;
      await edit(save => setRanks(save, settings, level)); return `Every soldier is now rank ${Math.max(1, Math.min(rankCap(settings), level))}.`;
    } },
    campaigns: { usage: 'campaigns', help: 'List published campaigns and their status. Other commands take a name or planet; one word is enough.', run: () =>
      findCampaigns(host.content, 'all').map(c => `${campaignStatus(host.save(), host.content.library, c).padEnd(12)} ${c.name}${c.planet && c.planet !== c.name ? ` (${c.planet})` : ''}`).join('\n') },
    complete: { usage: 'complete <campaign | all>', help: 'Mark campaigns won (grants their unlocks). Completed campaigns cannot be replayed until reopened.', run: async ([which]) => {
      if (!which) throw new Error('Usage: complete <campaign | all>');
      const found = findCampaigns(host.content, which);
      await edit(save => completeCampaigns(save, host.content, found.map(c => c.id)));
      return `Completed: ${found.map(c => c.name).join(', ')}.`;
    } },
    reopen: { usage: 'reopen <campaign | all>', help: 'Make completed campaigns playable again (keeps unlocks).', run: async ([which]) => {
      if (!which) throw new Error('Usage: reopen <campaign | all>');
      const found = findCampaigns(host.content, which);
      await edit(save => reopenCampaigns(save, found.map(c => c.id)));
      return `Reopened: ${found.map(c => c.name).join(', ')}.`;
    } },
    reset: { usage: 'reset', help: "Back to a new player's save.",
      run: async () => { await edit(save => resetProfile(save, settings)); return `Fresh profile. ${summary()}`; } },
    hints: { usage: 'hints reset', help: 'Show every tutorial hint again.', run: ([sub]) => {
      if (sub !== 'reset') throw new Error('Usage: hints reset');
      hints.reset(); return 'Hints will show again.';
    } },
    win: { usage: 'win', help: 'In a battle: destroy every enemy.', run: () => wipeTeam(1) },
    lose: { usage: 'lose', help: 'In a battle: destroy every Plutonian.', run: () => wipeTeam(0) },
    persist: { usage: 'persist [on | off]', help: 'Keep the dev save across reloads (this browser only). Off forgets it.', run: ([mode]) => {
      if (mode === undefined) return `persist is ${persisting() ? 'on' : 'off'}.`;
      if (mode !== 'on' && mode !== 'off') throw new Error('Usage: persist [on | off]');
      const save = host.save();
      setPersisting(mode === 'on', save.revision >= 1 ? JSON.stringify(save) : null);
      return mode === 'on' ? 'Reloads now keep this save.' : 'Persist off: the next reload starts a new player.';
    } },
    snap: { usage: 'snap <save|load|delete> <name> | snap', help: 'Named save snapshots in this browser: set up a state once, jump back to it any time.', run: async ([sub, name]) => {
      if (!sub || sub === 'list') return `Snapshots: ${snapshotNames().join(', ') || 'none'}`;
      if (!name) throw new Error(`Usage: snap ${sub} <name>`);
      if (sub === 'save') { writeSnapshot(name, JSON.stringify(host.save())); return `Saved snapshot "${name}".`; }
      if (sub === 'delete') { deleteSnapshot(name); return `Deleted snapshot "${name}".`; }
      if (sub === 'load') {
        const snapshot = JSON.parse(readSnapshot(name)) as CampaignSave;
        // Validate with the current content and save format before it replaces anything.
        const decoded = decodeCampaign(JSON.stringify({ ...snapshot, revision: Math.max(1, snapshot.revision) }), settings);
        await edit(() => decoded);
        return `Loaded snapshot "${name}". ${summary()}`;
      }
      throw new Error('Usage: snap <save|load|delete> <name>');
    } },
    clear: { usage: 'clear', help: 'Clear this log.', run: () => { log.replaceChildren(); return ''; } },
  };

  const style = document.createElement('style');
  style.textContent = `
    .pdc-toggle { position: fixed; left: max(6px, env(safe-area-inset-left)); bottom: max(6px, env(safe-area-inset-bottom)); z-index: 2147483000;
      font: 600 11px/1 ui-monospace, Menlo, Consolas, monospace; color: #9effa8; background: #000a; border: 1px solid #9effa855;
      border-radius: 6px; padding: 6px 7px; opacity: .55; cursor: var(--cursor-dart, pointer); }
    .pdc-toggle:hover { opacity: 1; }
    .pdc { position: fixed; inset: 0 0 auto 0; z-index: 2147483001; max-height: 55vh; display: flex; flex-direction: column;
      padding: max(8px, env(safe-area-inset-top)) max(8px, env(safe-area-inset-right)) 8px max(8px, env(safe-area-inset-left));
      background: #050a08ee; border-bottom: 1px solid #9effa855; color: #d8ffe0; font: 12px/1.4 ui-monospace, Menlo, Consolas, monospace;
      box-shadow: 0 8px 30px #000a; }
    .pdc[hidden] { display: none; }
    .pdc-log { flex: 1; overflow: auto; white-space: pre-wrap; margin: 0 0 6px; min-height: 3em; }
    .pdc-log .in { color: #9effa8; } .pdc-log .err { color: #ff8a80; } .pdc-log .note { color: #8aa; }
    .pdc-row { display: flex; gap: 6px; }
    .pdc input { flex: 1; min-width: 0; font: inherit; font-size: 16px; color: #fff; background: #0008; border: 1px solid #9effa855; border-radius: 4px; padding: 6px 8px; }
    .pdc button { font: inherit; color: #9effa8; background: #0008; border: 1px solid #9effa855; border-radius: 4px; padding: 5px 8px; cursor: var(--cursor-dart, pointer); }
    .pdc-quick { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }`;
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.className = 'pdc-toggle'; toggle.textContent = '>_'; toggle.title = 'Dev console (`)';
  toggle.setAttribute('data-dev-console', DEV_CONSOLE_MARKER);
  // Automated browser smoke tests click around the screen; keep the corner button out of their way.
  toggle.hidden = navigator.webdriver;
  const panel = document.createElement('section');
  panel.className = 'pdc'; panel.hidden = true; panel.setAttribute('aria-label', 'Developer console');
  panel.innerHTML = `<pre class="pdc-log" aria-live="polite"></pre>
    <form class="pdc-row"><input aria-label="Command" placeholder="help · all · credits +5k · win" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button type="submit">Run</button><button type="button" data-close aria-label="Close console">×</button></form>
    <div class="pdc-quick">${QUICK.map(command => `<button type="button" data-quick="${command}">${command}</button>`).join('')}</div>`;
  const log = panel.querySelector<HTMLPreElement>('.pdc-log')!;
  const input = panel.querySelector<HTMLInputElement>('input')!;
  document.head.append(style);
  document.body.append(toggle, panel);

  const history: string[] = [];
  let cursor = 0;
  const print = (text: string, kind?: 'in' | 'err' | 'note') => {
    if (!text) return;
    const line = document.createElement('div');
    if (kind) line.className = kind;
    line.textContent = text;
    log.append(line); log.scrollTop = log.scrollHeight;
  };
  async function run(line: string) {
    line = line.trim();
    if (!line) return;
    if (history[history.length - 1] !== line) history.push(line);
    cursor = history.length;
    print(`> ${line}`, 'in');
    const [name, ...args] = line.split(/\s+/);
    const command = commands[name.toLowerCase()];
    if (!command) { print(`Unknown command "${name}". Type help.`, 'err'); return; }
    try { print(await command.run(args)); }
    catch (error) { print(error instanceof Error ? error.message : String(error), 'err'); }
  }
  function setOpen(open: boolean) {
    panel.hidden = !open;
    if (open) { input.focus(); if (!log.childElementCount) print('Dev console. Type help, or tap a button. ` toggles.', 'note'); }
    else input.blur();
  }

  panel.querySelector('form')!.addEventListener('submit', event => { event.preventDefault(); const line = input.value; input.value = ''; void run(line); });
  panel.querySelector('[data-close]')!.addEventListener('click', () => setOpen(false));
  for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-quick]')) button.addEventListener('click', () => void run(button.dataset.quick!));
  toggle.addEventListener('click', () => setOpen(panel.hidden));

  // Window capture runs before the game's own key handlers (Escape = back, number keys = upgrades), so typing in the
  // console never reaches the game. The default action still types the character.
  const events = new AbortController();
  window.addEventListener('keydown', event => {
    const inConsole = event.target instanceof Node && panel.contains(event.target);
    const typingElsewhere = !inConsole && event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]');
    if (event.code === 'Backquote' && !typingElsewhere) {
      event.preventDefault(); event.stopImmediatePropagation(); setOpen(panel.hidden); return;
    }
    if (!inConsole) return;
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { event.preventDefault(); setOpen(false); }
    else if (event.key === 'Enter' && event.target === input) { event.preventDefault(); const line = input.value; input.value = ''; void run(line); }
    else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.target === input && history.length) {
      event.preventDefault();
      cursor = Math.max(0, Math.min(history.length, cursor + (event.key === 'ArrowUp' ? -1 : 1)));
      input.value = history[cursor] ?? '';
    } else if (event.key === 'Tab' && event.target === input) {
      event.preventDefault();
      const matches = Object.keys(commands).filter(name => name.startsWith(input.value.trim().toLowerCase()));
      if (matches.length === 1) input.value = `${matches[0]} `; else if (matches.length) print(matches.join('  '), 'note');
    }
  }, { capture: true, signal: events.signal });
  // Keys typed in the console must not reach the game either.
  for (const type of ['keyup', 'keypress'] as const) {
    window.addEventListener(type, event => { if (event.target instanceof Node && panel.contains(event.target)) event.stopImmediatePropagation(); }, { capture: true, signal: events.signal });
  }

  return () => { events.abort(); toggle.remove(); panel.remove(); style.remove(); };
}
