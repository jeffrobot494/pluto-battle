const key = 'pluto-battle-editor-library-v1';

export async function loadLibrary() {
  if (window.top === window) return localStorage.getItem(key); // @rundot-ignore-storage Standalone browser only.
  const { default: api } = await import('@series-inc/rundot-game-sdk/api');
  let timer = 0;
  try {
    return await Promise.race([api.appStorage.getItem(key), new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('Storage did not respond.')), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

export async function saveLibrary(value: string) {
  if (window.top === window) { localStorage.setItem(key, value); return; } // @rundot-ignore-storage Standalone browser only.
  const { default: api } = await import('@series-inc/rundot-game-sdk/api');
  await api.appStorage.setItem(key, value);
}
