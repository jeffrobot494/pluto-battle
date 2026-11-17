import './style.css';
import './ship.css';

const root = document.querySelector<HTMLElement>('#app')!;
const query = new URLSearchParams(location.search);
if ((import.meta.env.DEV || import.meta.env.MODE === 'browser-test') &&
  ['sandbox', 'terrain', 'flat', 'map', 'replay'].some(key => query.has(key))) {
  const { mountSandbox } = await import('./main.ts');
  await mountSandbox(root);
} else {
  const { mountStart } = await import('./start-screen.ts');
  mountStart(root);
}
