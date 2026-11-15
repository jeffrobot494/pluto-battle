import { currentMission, decodeCampaign, type CampaignContent, type CampaignSave } from './campaign.ts';

const KEY = 'pluto-battle-campaign-v1';
export interface CampaignStorage {
  read(): Promise<string | null>;
  swap(expected: string | null, value: string): Promise<{ swapped: true } | { swapped: false; currentValue: string | null }>;
}

export function isHostedRundotGame() {
  return window.parent !== window || 'ReactNativeWebView' in window;
}

export function memoryCampaignStorage(): CampaignStorage {
  let data: string | null = null;
  return {
    async read() { return data; },
    async swap(expected, value) {
      if (expected !== data) return { swapped: false, currentValue: data };
      data = value;
      return { swapped: true, currentValue: data };
    },
  };
}

async function indexedCampaignStorage(): Promise<CampaignStorage> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(KEY, 1); // @rundot-ignore-storage Standalone adapter only.
    request.onupgradeneeded = () => request.result.createObjectStore('save');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  function access<T>(mode: IDBTransactionMode, update: (value: string | null, store: IDBObjectStore) => T) {
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('save', mode), store = transaction.objectStore('save'), request = store.get(KEY);
      let result: T;
      request.onsuccess = () => { result = update(request.result ?? null, store); };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error('The campaign save was interrupted.'));
    });
  }
  return {
    read: () => access('readonly', value => value),
    swap: (expected, value) => access('readwrite', (currentValue, store) => {
      if (expected !== currentValue) return { swapped: false, currentValue };
      store.put(value, KEY);
      return { swapped: true };
    }),
  };
}

export async function campaignStorage(): Promise<CampaignStorage> {
  if ((import.meta.env.DEV || import.meta.env.MODE === 'browser-test')
      && !isHostedRundotGame()) {
    return standaloneCampaignStorage();
  }
  const { default: api } = await import('@series-inc/rundot-game-sdk/api');
  return {
    read: () => api.appStorage.getItem(KEY),
    swap: (expected, value) => api.appStorage.compareAndSwap(KEY, expected, value),
  };
}

function standaloneCampaignStorage(): CampaignStorage | Promise<CampaignStorage> {
  if (!navigator.locks) return indexedCampaignStorage();
  const storage = window.localStorage; // @rundot-ignore-storage Standalone adapter only.
  return {
    async read() { return storage.getItem(KEY); },
    async swap(expected, value) {
      return navigator.locks.request(KEY, () => {
        const currentValue = storage.getItem(KEY);
        if (currentValue !== expected) return { swapped: false, currentValue };
        storage.setItem(KEY, value);
        return { swapped: true };
      });
    },
  };
}

export class CampaignStore {
  private raw: string | null;
  private state: CampaignSave;
  private pending?: { raw: string; operation: string };
  private writing = false;
  private readonly storage: CampaignStorage;
  private readonly content: CampaignContent;

  private constructor(storage: CampaignStorage, content: CampaignContent, raw: string | null) {
    this.storage = storage;
    this.content = content;
    this.raw = raw;
    this.state = this.parse(raw);
  }

  static async open(storage: CampaignStorage, content: CampaignContent) {
    return new CampaignStore(storage, content, await storage.read());
  }

  get save(): CampaignSave { return this.state; }

  private parse(raw: string | null) {
    const save = decodeCampaign(raw);
    if (save.run) currentMission(save, this.content);
    return save;
  }

  private adopt(raw: string | null) {
    this.state = this.parse(raw);
    this.raw = raw;
  }

  async commit(update: (save: CampaignSave) => CampaignSave, operation = crypto.getRandomValues(new Uint32Array(4)).join('-')) {
    if (this.writing) throw new Error('A campaign save is already in progress.');
    this.writing = true;
    try {
      // A failed response may have followed a successful write. Reconcile before accepting more actions.
      if (this.pending) {
        const current = await this.storage.read();
        const pending = this.pending;
        this.pending = undefined;
        if (current !== this.raw) {
          this.adopt(current);
          if (current === pending.raw && operation === pending.operation) return this.state;
          throw new Error('Campaign progress changed elsewhere. The latest save was loaded.');
        }
      }
      const next = { ...update(this.state), revision: this.state.revision + 1, operation };
      const raw = JSON.stringify(next);
      this.pending = { raw, operation };
      let response: Awaited<ReturnType<CampaignStorage['swap']>>;
      try {
        response = await this.storage.swap(this.raw, raw);
      } catch (error) {
        const latest = await this.storage.read().catch(() => undefined);
        if (latest !== undefined && latest === raw) response = { swapped: true };
        else if (latest !== undefined && latest !== this.raw) response = { swapped: false, currentValue: latest };
        else { if (latest !== undefined) this.pending = undefined; throw error; }
      }
      this.pending = undefined;
      if (!response.swapped) {
        this.adopt(response.currentValue);
        throw new Error('Campaign progress changed elsewhere. The latest save was loaded.');
      }
      this.state = next;
      this.raw = raw;
      return next;
    } finally { this.writing = false; }
  }
}
