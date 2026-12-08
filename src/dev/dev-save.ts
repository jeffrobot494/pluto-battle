/**
 * Dev builds keep the campaign in memory, so every reload starts a new player. The dev console's `persist on`
 * mirrors the save into this browser's localStorage instead, and `snap` keeps named copies to jump back to.
 * Dev server only: nothing outside src/dev imports this except the DEV-gated branch in frontend.ts.
 */
import type { CampaignStorage } from '../campaign-storage.ts';

const PERSIST_FLAG = 'pluto-dev-persist';
const SAVE_KEY = 'pluto-dev-campaign';
const SNAPSHOTS_KEY = 'pluto-dev-snapshots';

function storage() {
  try { return window.localStorage; } // @rundot-ignore-storage Dev server only; src/dev is stripped from builds.
  catch { throw new Error('This browser has no localStorage here.'); }
}

export const persisting = () => { try { return storage().getItem(PERSIST_FLAG) === '1'; } catch { return false; } };

/** In-memory save that is also written to localStorage while `persist` is on. */
export function devCampaignStorage(): CampaignStorage {
  let data = persisting() ? storage().getItem(SAVE_KEY) : null;
  return {
    async read() { return data; },
    async swap(expected, value) {
      if (expected !== data) return { swapped: false, currentValue: data };
      data = value;
      if (persisting()) storage().setItem(SAVE_KEY, value);
      return { swapped: true };
    },
  };
}

/** A saved dev campaign that no longer decodes (the save format changed): forget it rather than block startup. */
export function discardPersistedSave() { try { storage().removeItem(SAVE_KEY); } catch { /* nothing to discard */ } }

/** `raw` is the current save as JSON, or null when nothing has been saved yet. */
export function setPersisting(on: boolean, raw: string | null) {
  const store = storage();
  if (on) { store.setItem(PERSIST_FLAG, '1'); if (raw) store.setItem(SAVE_KEY, raw); }
  else { store.removeItem(PERSIST_FLAG); store.removeItem(SAVE_KEY); }
}

function snapshots(): Record<string, string> {
  try { return JSON.parse(storage().getItem(SNAPSHOTS_KEY) ?? '{}') ?? {}; } catch { return {}; }
}
export const snapshotNames = () => Object.keys(snapshots()).sort();
export function writeSnapshot(name: string, raw: string) {
  storage().setItem(SNAPSHOTS_KEY, JSON.stringify({ ...snapshots(), [name]: raw }));
}
export function readSnapshot(name: string) {
  const raw = snapshots()[name];
  if (raw === undefined) throw new Error(`No snapshot called "${name}". Saved: ${snapshotNames().join(', ') || 'none'}.`);
  return raw;
}
export function deleteSnapshot(name: string) {
  const all = snapshots();
  if (!(name in all)) throw new Error(`No snapshot called "${name}".`);
  delete all[name];
  storage().setItem(SNAPSHOTS_KEY, JSON.stringify(all));
}
