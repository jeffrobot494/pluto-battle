import './analytics.ts';
import './style.css';
import './holo-theme.css';
import './menu-blocks.css';
import './report.css';
import './simulator.css';
import './rundot-storage.ts';
import { initializeAudio } from './audio-runtime.ts';
import { music } from './music.ts';

initializeAudio();

const root = document.querySelector<HTMLElement>('#app')!;
const query = new URLSearchParams(location.search);
// No top-level await here: lazily loaded screens (the ship menu) import modules bundled into this entry chunk, and an
// entry that awaits them would deadlock the production build (a blank screen with only the audio button).
const mounted = (import.meta.env.DEV || import.meta.env.MODE === 'browser-test') &&
  ['sandbox', 'terrain', 'flat', 'map', 'biome', 'replay'].some(key => query.has(key))
  ? import('./main.ts').then(({ mountSandbox }) => mountSandbox(root))
  : import('./frontend.ts').then(({ mountFrontend }) => {
    // The ship menu is the default. Automated browsers keep the button menu that the older smoke scripts drive,
    // unless they ask for ?frontend=ship (scripts/menu-ship-smoke.mjs).
    const frontend = query.get('frontend') ?? (navigator.webdriver ? 'buttons' : 'ship');
    return mountFrontend(root, frontend === 'buttons' ? frontend : 'ship');
  });

// Start once the screen is up when the browser/host allows it; gesture listeners retry if blocked.
void mounted.then(() => music.unlock());
