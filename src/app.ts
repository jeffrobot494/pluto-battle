import './analytics.ts';
import './style.css';
import './holo-theme.css';
import './menu-blocks.css';
import './report.css';
import './simulator.css';
import './rundot-storage.ts';
import { initializeAudio } from './audio-runtime.ts';
import { music } from './music.ts';
import { BOOT_STAGES, bootFailed, bootProgress, dismissBoot } from './boot-screen.ts';

bootProgress(BOOT_STAGES.code);
initializeAudio();

const root = document.querySelector<HTMLElement>('#app')!;
const query = new URLSearchParams(location.search);
const sandbox = (import.meta.env.DEV || import.meta.env.MODE === 'browser-test') &&
  ['sandbox', 'terrain', 'flat', 'map', 'biome', 'replay'].some(key => query.has(key));
// The ship menu is the default. Automated browsers keep the button menu that the older smoke scripts drive,
// unless they ask for ?frontend=ship (scripts/menu-ship-smoke.mjs).
const presentation = (query.get('frontend') ?? (navigator.webdriver ? 'buttons' : 'ship')) === 'buttons' ? 'buttons' : 'ship';
if (!sandbox) {
  // Title music as soon as the browser allows; if autoplay is blocked, the first tap or key starts it (audio-runtime.ts).
  music.setContext('title');
  void music.unlock();
}
if (!sandbox && presentation === 'ship') {
  // Download the ship model alongside the code and the save, filling the boot screen's bar (the menu reveals it).
  const { modelStart, modelEnd } = BOOT_STAGES;
  void import('./menu-ship/ship-scene.js').then(({ preloadShipModel }) => preloadShipModel(event => {
    // Compressed responses report no total: estimate from the model's size (about 4 MB).
    const total = event.lengthComputable && event.total > 0 ? event.total : 4.2e6;
    bootProgress(modelStart + (modelEnd - modelStart) * Math.min(0.98, event.loaded / total));
  })).catch(() => { /* the scene reports load failures itself */ });
}
// No top-level await here: lazily loaded screens (the ship menu) import modules bundled into this entry chunk, and an
// entry that awaits them would deadlock the production build (a blank screen with only the audio button).
const mounted = sandbox
  ? import('./main.ts').then(({ mountSandbox }) => mountSandbox(root))
  : import('./frontend.ts').then(({ mountFrontend }) => mountFrontend(root, presentation));

// The ship menu lifts the boot screen with its reveal (menu-ship-frontend.ts); other screens have nothing to wait for.
void mounted.then(() => {
  if (sandbox) void music.unlock();
  if (sandbox || presentation !== 'ship') dismissBoot();
}, reason => { console.error('The game could not start', reason); bootFailed(); });
