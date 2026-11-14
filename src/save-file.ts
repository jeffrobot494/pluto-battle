/**
 * Saves an exported file. Under the dev server it goes to artifacts/replays in the repo (vite.config.ts), where AI tools
 * and Claude can find it; otherwise, or if that fails, the browser downloads it. Resolves to where it went.
 */
export async function downloadJson(json: string, filename: string): Promise<string> {
  if (import.meta.env.DEV) {
    try {
      const response = await fetch(`/api/save-file?name=${encodeURIComponent(filename)}`, { method: 'POST', body: json, headers: { 'Content-Type': 'application/json' } });
      if (response.ok) return ((await response.json()) as { path: string }).path;
    } catch { /* fall back to a download */ }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return `Downloads/${filename}`;
}
