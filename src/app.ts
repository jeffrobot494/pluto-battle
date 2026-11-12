import './style.css';

const parameters = new URLSearchParams(location.search);
const fixture = import.meta.env.MODE === 'browser-test' && !parameters.has('editors');
const sandbox = fixture || ['sandbox', 'flat', 'map', 'terrain', 'replay'].some(key => parameters.has(key));
if (sandbox) {
  await import('./main.ts');
} else {
  const { mountEditors } = await import('./editor-app.ts');
  await mountEditors(document.querySelector<HTMLElement>('#app')!);
}
