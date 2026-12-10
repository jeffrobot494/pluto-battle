/**
 * "Add to Home Screen" through the RUN host (RundotGameAPI.system.canAddToHomeScreen / addToHomeScreen).
 * Outside the host, on iOS, once installed, or during the host's per-session cooldown after a dismissal,
 * the host reports it can't prompt and the game shows no button.
 */
type Api = typeof import('@series-inc/rundot-game-sdk/api').default;

const hosted = window.parent !== window || 'ReactNativeWebView' in window;
let api: Api | undefined;
let loading: Promise<Api | undefined> | undefined;
const loadApi = () => loading ??= hosted
  ? import('@series-inc/rundot-game-sdk/api').then(module => api = module.default).catch(() => undefined)
  : Promise.resolve(undefined);

/** Whether a "Add to Home Screen" button would work right now. Ask each time the button could appear. */
export async function canAddToHomeScreen(): Promise<boolean> {
  const host = await loadApi();
  if (!host) return false;
  try { return await host.system.canAddToHomeScreen(); }
  catch (error) { console.warn('Add to Home Screen check failed', error); return false; }
}

/**
 * Show the host's Add to Home Screen prompt. Call straight from a tap handler (browsers drop install prompts that
 * don't come from a tap): canAddToHomeScreen() has already loaded the SDK, so nothing is awaited before the call.
 */
export async function addToHomeScreen(): Promise<boolean> {
  if (!api) return false;
  try { return (await api.system.addToHomeScreen()).added; }
  catch (error) { console.warn('Add to Home Screen failed', error); return false; }
}
