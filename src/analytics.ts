import { PlayerJourney, type JourneyContext } from './journey.ts';
import { JourneyStorage } from './journey-storage.ts';
import { BUILD_ID } from './build-id.ts';

interface AnalyticsHost {
  analytics: {
    recordCustomEvent(name: string, payload: JourneyContext): Promise<void>;
    trackFunnelStep(step: number, name: string, funnel: string): Promise<void>;
  };
}
const debug = import.meta.env.DEV || import.meta.env.MODE === 'browser-test';
const events: { name: string; payload: JourneyContext }[] = [];
const pending: ((host: AnalyticsHost) => Promise<void>)[] = [];
let host: AnalyticsHost | undefined;
const hosted = window.parent !== window || 'ReactNativeWebView' in window;
const sessionId = crypto.getRandomValues(new Uint32Array(4)).join('-');
// Explicit proof builds only. The same journey ID/events/lifecycle callbacks feed both outputs.
const journeyStore = hosted && import.meta.env.VITE_PLAYER_SESSION_PROOF === '1' ? new JourneyStorage(sessionId) : undefined;
function send(call: (api: AnalyticsHost) => Promise<void>) {
  if (host) void Promise.resolve().then(() => call(host!)).catch(() => {});
  else if (hosted && pending.length < 100) pending.push(call);
}
export const journey = new PlayerJourney({
  event(name, payload) {
    journeyStore?.record(name, payload);
    if (debug) { events.push({ name, payload }); if (events.length > 250) events.shift(); }
    send(api => api.analytics.recordCustomEvent(name, payload));
  },
  funnel(step, name, funnel) { send(api => api.analytics.trackFunnelStep(step, name, funnel)); },
}, () => performance.now(), sessionId, BUILD_ID);

journey.checkpoint('game_loaded');
document.addEventListener('visibilitychange', () => {
  if (document.hidden) journey.end('hidden'); else journey.resume();
});
window.addEventListener('pagehide', () => journey.end('pagehide'));
window.addEventListener('pageshow', () => { if (!document.hidden) journey.resume(); });
if (debug) Reflect.set(window, '__journeyEvents', events);

// Start independently of rendering/settings. Early checkpoints queue while the SDK initializes.
if (hosted) void import('@series-inc/rundot-game-sdk/api').then(({ default: api }) => {
  host = api;
  for (const call of pending.splice(0)) send(call);
  // onPause can mean a host overlay/ad, so it must not count as a player quitting.
  api.lifecycles.onQuit(() => journey.end('quit'));
  if (journeyStore) void api.initializeAsync().then(() => {
    if (api.system.isMobile()) return journeyStore.connect(api);
  }).catch(() => { console.warn('Journey proof: SDK initialization failed'); });
}).catch(() => { pending.length = 0; });
