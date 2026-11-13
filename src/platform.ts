export type Platform = 'desktop' | 'mobile';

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
