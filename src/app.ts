import './analytics.ts';
import './style.css';
import './ship.css';
import './rundot-storage.ts';
import { initializeAudio } from './audio-runtime.ts';
import { music } from './music.ts';

initializeAudio();

const root = document.querySelector<HTMLElement>('#app')!;
const query = new URLSearchParams(location.search);
if ((import.meta.env.DEV || import.meta.env.MODE === 'browser-test') &&
  ['sandbox', 'terrain', 'flat', 'map', 'biome', 'replay'].some(key => query.has(key))) {
  const { mountSandbox } = await import('./main.ts');
  await mountSandbox(root);
} else {
  const { mountFrontend } = await import('./frontend.ts');
  // The ship menu is the default. Automated browsers keep the button menu that the older smoke scripts drive,
  // unless they ask for ?frontend=ship (scripts/menu-ship-smoke.mjs).
  const frontend = query.get('frontend') ?? (navigator.webdriver ? 'buttons' : 'ship');
  await mountFrontend(root, frontend === '3d' || frontend === 'buttons' ? frontend : 'ship');
}

// Start immediately when the browser/host allows it; gesture listeners retry if blocked.
void music.unlock();
