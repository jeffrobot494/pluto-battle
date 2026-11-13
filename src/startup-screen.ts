export type Platform = 'desktop' | 'mobile';
export type StartupScreen = 'editor' | 'sandbox';

/** Which screen the game opens on for each platform, when the URL does not choose one. */
export const DEFAULT_SCREEN: Record<Platform, StartupScreen> = {
  desktop: 'sandbox',
  mobile: 'sandbox',
};

const SANDBOX_PARAMS = ['sandbox', 'flat', 'map', 'terrain', 'replay'];

let detected: Promise<Platform> | undefined;
/** Inside the RUN host the SDK knows the platform; a standalone browser falls back to device hints. Asked once. */
export function detectPlatform(): Promise<Platform> { return detected ??= askPlatform(); }
async function askPlatform(): Promise<Platform> {
  if (window.top !== window) {
    try {
      const { default: api } = await import('@series-inc/rundot-game-sdk/api');
      return api.system.isMobile() ? 'mobile' : 'desktop';
    } catch (error) { console.warn('Platform unavailable from host; guessing from device', error); }
  }
  const mobileAgent = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  return mobileAgent || touchOnly ? 'mobile' : 'desktop';
}

/** URL parameters win (`?editors` or a sandbox key like `?sandbox`); otherwise the platform default. */
export async function chooseStartupScreen(parameters: URLSearchParams, browserTest: boolean): Promise<StartupScreen> {
  if (parameters.has('editors')) return 'editor';
  if (browserTest || SANDBOX_PARAMS.some(key => parameters.has(key))) return 'sandbox';
  return DEFAULT_SCREEN[await detectPlatform()];
}
