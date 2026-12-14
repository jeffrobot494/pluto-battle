/**
 * Dev builds keep the campaign in memory, so every reload starts a new player. The dev console's `persist on`
 * mirrors the save into this browser's localStorage instead, and `snap` keeps named copies to jump back to.
 * Dev server only: nothing outside src/dev imports this except the DEV-gated branch in frontend.ts.
 */
import type { CampaignStorage } from '../campaign-storage.ts';

const PERSIST_FLAG = 'pluto-dev-persist';
const SAVE_KEY = 'pluto-dev-campaign';
const SNAPSHOTS_KEY = 'pluto-dev-snapshots';
const testKey = (base: string) => new URLSearchParams(location.search).get('catalog') === 'campaign-expansion' ? `${base}-expansion` : base;

function storage() {
  try { return window.localStorage; } // @rundot-ignore-storage Dev server only; src/dev is stripped from builds.
  catch { throw new Error('This browser has no localStorage here.'); }
}

export const persisting = () => { try { return storage().getItem(testKey(PERSIST_FLAG)) === '1'; } catch { return false; } };

/** In-memory save that is also written to localStorage while `persist` is on. */
export function devCampaignStorage(): CampaignStorage {
  const key = testKey(SAVE_KEY);
  let data = persisting() ? storage().getItem(key) : null;
  return {
    async read() { return data; },
    async swap(expected, value) {
      if (expected !== data) return { swapped: false, currentValue: data };
      data = value;
      if (persisting()) storage().setItem(key, value);
      return { swapped: true };
    },
  };
}

/** A saved dev campaign that no longer decodes (the save format changed): forget it rather than block startup. */
export function discardPersistedSave() { try { storage().removeItem(testKey(SAVE_KEY)); } catch { /* nothing to discard */ } }

/** `raw` is the current save as JSON, or null when nothing has been saved yet. */
export function setPersisting(on: boolean, raw: string | null) {
  const store = storage(), flag = testKey(PERSIST_FLAG), key = testKey(SAVE_KEY);
  if (on) { store.setItem(flag, '1'); if (raw) store.setItem(key, raw); }
  else { store.removeItem(flag); store.removeItem(key); }
}

function snapshots(): Record<string, string> {
  try { return JSON.parse(storage().getItem(testKey(SNAPSHOTS_KEY)) ?? '{}') ?? {}; } catch { return {}; }
}
export const snapshotNames = () => Object.keys(snapshots()).sort();
export function writeSnapshot(name: string, raw: string) {
  storage().setItem(testKey(SNAPSHOTS_KEY), JSON.stringify({ ...snapshots(), [name]: raw }));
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
  storage().setItem(testKey(SNAPSHOTS_KEY), JSON.stringify(all));
}
