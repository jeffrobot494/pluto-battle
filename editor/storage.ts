/**
 * The editor reads and writes the shipped content files (content/library.json, content/game-settings.json,
 * content/tuning-defaults.json) through the
 * editor dev server (see vite.editor.config.ts). The game bundles those files; it never talks to these endpoints.
 */
async function load(endpoint: string): Promise<string> {
  const response = await fetch(endpoint, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${endpoint} ${response.status}: ${await response.text()}`);
  return response.text();
}

async function save(endpoint: string, value: string) {
  const response = await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: value });
  if (!response.ok) throw new Error(`${endpoint} ${response.status}: ${await response.text()}`);
}

export const loadLibrary = () => load('/api/library');
export const saveLibrary = (value: string) => save('/api/library', value);
export const loadGameSettings = () => load('/api/game-settings');
export const saveGameSettings = (value: string) => save('/api/game-settings', value);
export const loadTuningDefaults = () => load('/api/tuning-defaults');

/** Saves a campaign preview image into public/campaign-previews and returns its path for Campaign.preview.image. */
export async function uploadCampaignPreview(campaignId: string, image: Blob): Promise<string> {
  const response = await fetch(`/api/campaign-preview?id=${encodeURIComponent(campaignId)}`, { method: 'POST', headers: { 'Content-Type': image.type }, body: image });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json() as { path: string }).path;
}
