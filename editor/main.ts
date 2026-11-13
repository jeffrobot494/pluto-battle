import '../src/style.css';
import { mountEditors } from './app.ts';

await mountEditors(document.querySelector<HTMLElement>('#app')!);
