/**
 * The editor reads and writes content/library.json through the editor dev server
 * (see vite.editor.config.ts). The game bundles that file; it never talks to this endpoint.
 */
const ENDPOINT = '/api/library';

async function failure(response: Response) {
  return new Error(`Library ${response.status}: ${await response.text()}`);
}

export async function loadLibrary(): Promise<string> {
  const response = await fetch(ENDPOINT, { cache: 'no-store' });
  if (!response.ok) throw await failure(response);
  return response.text();
}

export async function saveLibrary(value: string) {
  const response = await fetch(ENDPOINT, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: value });
  if (!response.ok) throw await failure(response);
}
