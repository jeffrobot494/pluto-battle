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
  ['sandbox', 'terrain', 'flat', 'map', 'replay'].some(key => query.has(key))) {
  const { mountSandbox } = await import('./main.ts');
  await mountSandbox(root);
} else {
  const { mountFrontend } = await import('./frontend.ts');
  await mountFrontend(root, query.get('frontend') === '3d' ? '3d' : 'buttons');
}

// Start immediately when the browser/host allows it; gesture listeners retry if blocked.
void music.unlock();
