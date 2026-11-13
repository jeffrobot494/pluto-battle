import './style.css';
import { chooseStartupScreen } from './startup-screen.ts';

const parameters = new URLSearchParams(location.search);
const screen = await chooseStartupScreen(parameters, import.meta.env.MODE === 'browser-test');
if (screen === 'sandbox') {
  await import('./main.ts');
} else {
  const { mountEditors } = await import('./editor-app.ts');
  await mountEditors(document.querySelector<HTMLElement>('#app')!);
}
